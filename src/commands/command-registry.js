/**
 * Command Registry with Lazy Loading and Caching
 * Provides efficient command management with on-demand loading
 */
import { readdir } from 'fs/promises';
import { watch } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { container } from '../core/container.js';
import { CommandError } from '../core/errors.js';
import { getErrorMessage } from '../utils/error-message.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * @typedef {import('../../types/index.js').Command} RegisteredCommand
 */

/**
 * @param {unknown} value
 * @returns {value is RegisteredCommand}
 */
const isCommand = (value) =>
  value !== null &&
  typeof value === 'object' &&
  (() => {
    const command = /** @type {Record<string, unknown>} */ (value);
    return (
      Array.isArray(command['cmd']) &&
      command['cmd'].every((alias) => typeof alias === 'string') &&
      typeof command['run'] === 'function'
    );
  })();

/** @param {unknown} exports @returns {RegisteredCommand[]} */
const getCommandList = (exports) => {
  if (Array.isArray(exports)) return exports.filter(isCommand);
  if (isCommand(exports)) return [exports];
  if (exports !== null && typeof exports === 'object') {
    return Object.values(exports).filter(isCommand);
  }
  return [];
};

/** @param {RegisteredCommand} command */
const isDebugCommand = (command) => command?.debug === true;

const areDebugCommandsEnabled = () =>
  container.resolve('configManager').isFeatureEnabled('enableDebugCommands');

/**
 * Command metadata
 */
class CommandMetadata {
  /**
   * @param {string} category
   * @param {string} fileName
   * @param {string} modulePath
   */
  constructor(category, fileName, modulePath) {
    this.category = category;
    this.fileName = fileName;
    this.modulePath = modulePath;
    this.loaded = false;
    /** @type {Map<string, RegisteredCommand>|null} */
    this.commands = null;
    this.loadTime = 0;
    this.accessCount = 0;
    this.lastAccessed = null;
  }

  async load() {
    if (this.loaded && this.commands) {
      this.accessCount++;
      this.lastAccessed = Date.now();
      return this.commands;
    }

    const startTime = Date.now();

    try {
      const module = await import(this.modulePath);
      const exports = module.default || module;

      const commands = new Map();

      const commandList = getCommandList(exports);

      for (const cmd of commandList) {
        if (!cmd?.cmd || !cmd?.run || (isDebugCommand(cmd) && !areDebugCommandsEnabled())) {
          continue;
        }

        for (const alias of cmd.cmd) {
          commands.set(alias.toLowerCase(), {
            ...cmd,
            category: this.category,
            fileName: this.fileName,
            loadedAt: Date.now(),
          });
        }
      }

      this.commands = commands;
      this.loaded = true;
      this.loadTime = Date.now() - startTime;
      this.accessCount = 1;
      this.lastAccessed = Date.now();

      return commands;
    } catch (error) {
      throw new CommandError(
        `Failed to load command module ${this.modulePath}: ${getErrorMessage(error)}`,
        null,
        {
          modulePath: this.modulePath,
          category: this.category,
        },
      );
    }
  }

  unload() {
    this.loaded = false;
    this.commands = null;
  }

  getStats() {
    return {
      category: this.category,
      fileName: this.fileName,
      loaded: this.loaded,
      loadTime: this.loadTime,
      accessCount: this.accessCount,
      lastAccessed: this.lastAccessed,
      commandCount: this.commands ? this.commands.size : 0,
    };
  }
}

export class CommandRegistry {
  constructor() {
    /** @type {Map<string, Map<string, CommandMetadata>>} */
    this.metadata = new Map();
    /** @type {Map<string, CommandMetadata>} */
    this.commands = new Map();
    this.logger = null;
    this.cache = null;
    this.commandsPath = __dirname;
    this.initialized = false;
    /** @type {import('fs').FSWatcher[]} */
    this.watchers = [];
    /** @type {NodeJS.Timeout|null} */
    this.reloadTimer = null;
    this.reloading = false;
    this.pendingChanges = new Set();
  }

  async initialize() {
    this.logger = container.resolve('logger');
    this.cache = container.resolve('cache');

    await this.discoverCommands();

    this.initialized = true;
    this.logger.info('Command registry initialized', {
      categories: this.metadata.size,
      totalFiles: Array.from(this.metadata.values()).reduce((sum, cat) => sum + cat.size, 0),
    });

    if (container.resolve('configManager').get('enableHotReload')) {
      this.startHotReload();
    }
  }

  /** @param {{ cacheBust?: boolean; changedFiles?: string[] }} [options] */
  async discoverCommands({ cacheBust = false, changedFiles = [] } = {}) {
    const folders = await readdir(this.commandsPath, { withFileTypes: true });
    const nextMetadata = new Map();
    const nextCommands = new Map();

    for (const folder of folders.filter((f) => f.isDirectory())) {
      const categoryPath = join(this.commandsPath, folder.name);
      const categoryMetadata = new Map();

      try {
        const files = await readdir(categoryPath);
        const jsFiles = files.filter((file) => file.endsWith('.js') && file !== 'index.js');

        for (const file of jsFiles) {
          const fileName = file.slice(0, -3);
          const moduleUrl = pathToFileURL(join(categoryPath, file)).href;
          const moduleUrlWithCacheBust = new URL(moduleUrl);
          if (cacheBust) {
            moduleUrlWithCacheBust.searchParams.set('hotReload', `${Date.now()}-${Math.random()}`);
          }
          const modulePath = moduleUrlWithCacheBust.href;
          const metadata = new CommandMetadata(folder.name, fileName, modulePath);

          categoryMetadata.set(fileName, metadata);

          const aliases = await this.preRegisterCommands(metadata);
          for (const alias of aliases) nextCommands.set(alias, metadata);
        }

        nextMetadata.set(folder.name, categoryMetadata);
      } catch (error) {
        this.logger.error(`Failed to discover commands in ${folder.name}:`, error);
      }
    }

    const added = [...nextCommands.keys()].filter((name) => !this.commands.has(name));
    const deleted = [...this.commands.keys()].filter((name) => !nextCommands.has(name));
    const changedNames = new Set(
      changedFiles.map((file) => file.split(/[\\/]/).pop()?.replace(/\.js$/, '')),
    );
    const updated = [...nextCommands.entries()]
      .filter(([name, metadata]) => this.commands.has(name) && changedNames.has(metadata.fileName))
      .map(([name]) => name);

    this.metadata = nextMetadata;
    this.commands = nextCommands;

    if (cacheBust) {
      this.logger.info('Command registry hot reload complete', {
        categories: this.metadata.size,
        totalFiles: Array.from(this.metadata.values()).reduce((sum, cat) => sum + cat.size, 0),
        added,
        updated,
        deleted,
        changedFiles,
      });
    }
  }

  /**
   * Pre-register command aliases without loading the module
   * @param {CommandMetadata} metadata
   * @returns {Promise<string[]>}
   */
  async preRegisterCommands(metadata) {
    const aliases = [];
    try {
      const module = await import(metadata.modulePath);
      const exports = module.default || module;
      const commandList = getCommandList(exports);

      for (const cmd of commandList) {
        if (!cmd?.cmd || !cmd?.run || (isDebugCommand(cmd) && !areDebugCommandsEnabled())) {
          continue;
        }

        for (const alias of cmd.cmd) {
          aliases.push(alias.toLowerCase());
        }
      }
    } catch (error) {
      this.logger.debug(
        `Pre-registration failed for ${metadata.fileName}:`,
        getErrorMessage(error),
      );
    }
    return aliases;
  }

  startHotReload() {
    if (this.watchers.length) return;

    /** @param {string} eventType @param {string|Buffer|null} fileName @param {string} source */
    const reload = (eventType, fileName, source) => {
      if (fileName && !String(fileName).endsWith('.js')) return;
      this.pendingChanges.add(fileName ? `${source}/${String(fileName)}` : source);
      this.logger.info('Command source change detected', {
        eventType,
        file: fileName ? String(fileName) : null,
        source,
      });
      clearTimeout(this.reloadTimer ?? undefined);
      this.reloadTimer = setTimeout(() => this.reloadCommands(), 100);
    };

    this.watchers.push(
      watch(this.commandsPath, (eventType, fileName) => reload(eventType, fileName, 'root')),
    );

    for (const category of this.metadata.keys()) {
      const categoryPath = join(this.commandsPath, category);
      this.watchers.push(
        watch(categoryPath, (eventType, fileName) => reload(eventType, fileName, category)),
      );
    }

    this.logger.info('Command hot reload enabled', {
      environment: container.resolve('configManager').get('environment'),
      categories: this.metadata.size,
    });
  }

  async reloadCommands() {
    if (this.reloading) return;
    this.reloading = true;
    const changedFiles = [...this.pendingChanges];
    this.pendingChanges.clear();
    try {
      await this.discoverCommands({ cacheBust: true, changedFiles });
    } catch (error) {
      this.logger.error('Command registry hot reload failed', getErrorMessage(error));
    } finally {
      this.reloading = false;
    }
  }

  /**
   * Get command by name/alias
   * @param {string} commandName
   */
  async get(commandName) {
    if (!this.initialized) {
      throw new CommandError('Command registry not initialized');
    }

    const metadata = this.commands.get(commandName?.toLowerCase());

    if (!metadata) {
      return null;
    }

    // Load command if not already loaded
    const commands = await metadata.load();

    return commands.get(commandName?.toLowerCase());
  }

  /**
   * Get all loaded commands
   */
  async getAllLoaded() {
    const allCommands = new Map();

    for (const metadata of this.commands.values()) {
      if (metadata.loaded && metadata.commands) {
        for (const [name, command] of metadata.commands) {
          allCommands.set(name, command);
        }
      }
    }

    return allCommands;
  }

  /**
   * Get commands by category
   * @param {string} category
   */
  async getByCategory(category) {
    const categoryMetadata = this.metadata.get(category);

    if (!categoryMetadata) {
      return new Map();
    }

    const categoryCommands = new Map();

    for (const metadata of categoryMetadata.values()) {
      const commands = await metadata.load();

      for (const [name, command] of commands) {
        categoryCommands.set(name, command);
      }
    }

    return categoryCommands;
  }

  /**
   * Search commands
   * @param {string} query
   * @param {import('../../types/index.js').SearchCommandOptions} [options]
   */
  async search(query, options = {}) {
    const { includeCategory = false, includeDescription = false, limit = 50 } = options;
    /** @type {{ name: string, category?: string, fileName?: string, description?: string }[]} */
    const results = [];
    const lowerQuery = query.toLowerCase();

    for (const [commandName, metadata] of this.commands) {
      if (commandName.includes(lowerQuery)) {
        /** @type {{ name: string, category?: string, fileName?: string, description?: string }} */
        const entry = { name: commandName };

        if (includeCategory) {
          entry.category = metadata.category;
          entry.fileName = metadata.fileName;
        }

        if (includeDescription) {
          const commands = await metadata.load();
          const command = commands.get(commandName);
          if (command?.desc) {
            entry.description = command.desc;
          }
        }

        results.push(entry);
      }
    }

    return results.slice(0, limit);
  }

  /**
   * Load category
   * @param {string} category
   */
  async loadCategory(category) {
    const categoryMetadata = this.metadata.get(category);

    if (!categoryMetadata) {
      throw new CommandError(`Category not found: ${category}`);
    }

    const results = [];

    for (const metadata of categoryMetadata.values()) {
      await metadata.load();
      results.push(metadata.getStats());
    }

    return results;
  }

  /**
   * Unload category
   * @param {string} category
   */
  async unloadCategory(category) {
    const categoryMetadata = this.metadata.get(category);

    if (!categoryMetadata) {
      throw new CommandError(`Category not found: ${category}`);
    }

    for (const metadata of categoryMetadata.values()) {
      metadata.unload();
    }

    this.logger.info(`Unloaded category: ${category}`);
  }

  /**
   * Reload category
   * @param {string} category
   */
  async reloadCategory(category) {
    await this.unloadCategory(category);
    await this.loadCategory(category);
  }

  /**
   * Get registry statistics
   */
  getStats() {
    const stats = {
      categories: this.metadata.size,
      totalFiles: 0,
      loadedFiles: 0,
      totalCommands: this.commands.size,
      loadedCommands: 0,
      categoryBreakdown:
        /** @type {Record<string, { files: number, loadedFiles: number, commands: number, loadedCommands: number, totalLoadTime: number, totalAccessCount: number }>} */ ({}),
    };

    for (const [categoryName, categoryMetadata] of this.metadata) {
      const categoryStats = {
        files: categoryMetadata.size,
        loadedFiles: 0,
        commands: 0,
        loadedCommands: 0,
        totalLoadTime: 0,
        totalAccessCount: 0,
      };

      for (const metadata of categoryMetadata.values()) {
        stats.totalFiles++;

        if (metadata.loaded) {
          stats.loadedFiles++;
          categoryStats.loadedFiles++;
          stats.loadedCommands += metadata.commands ? metadata.commands.size : 0;
          categoryStats.loadedCommands += metadata.commands ? metadata.commands.size : 0;
        }

        categoryStats.totalLoadTime += metadata.loadTime;
        categoryStats.totalAccessCount += metadata.accessCount;
      }

      stats.categoryBreakdown[categoryName] = categoryStats;
    }

    return stats;
  }

  /**
   * Get detailed statistics for all commands
   */
  getDetailedStats() {
    const detailed = [];

    for (const [categoryName, categoryMetadata] of this.metadata) {
      for (const metadata of categoryMetadata.values()) {
        detailed.push({ categoryName, ...metadata.getStats() });
      }
    }

    return detailed;
  }

  /**
   * Clear cache for specific command
   * @param {string} commandName
   */
  async clearCommandCache(commandName) {
    const metadata = this.commands.get(commandName?.toLowerCase());

    if (metadata) {
      metadata.unload();
      this.logger.debug(`Cleared cache for command: ${commandName}`);
    }
  }

  /**
   * Clear all caches
   */
  async clearAllCaches() {
    for (const metadata of this.commands.values()) {
      metadata.unload();
    }

    this.logger.info('Cleared all command caches');
  }

  /**
   * Get hot commands (frequently accessed)
   * @param {number} [threshold]
   */
  getHotCommands(threshold = 10) {
    const hot = [];

    for (const metadata of this.commands.values()) {
      if (metadata.accessCount >= threshold) {
        hot.push({
          category: metadata.category,
          fileName: metadata.fileName,
          accessCount: metadata.accessCount,
          lastAccessed: metadata.lastAccessed,
          loadTime: metadata.loadTime,
        });
      }
    }

    return hot.sort((a, b) => b.accessCount - a.accessCount);
  }

  /**
   * Get cold commands (rarely accessed)
   * @param {number} [threshold]
   */
  getColdCommands(threshold = 1) {
    const cold = [];

    for (const metadata of this.commands.values()) {
      if (metadata.accessCount <= threshold) {
        cold.push({
          category: metadata.category,
          fileName: metadata.fileName,
          accessCount: metadata.accessCount,
          lastAccessed: metadata.lastAccessed,
          loaded: metadata.loaded,
        });
      }
    }

    return cold.sort((a, b) => a.accessCount - b.accessCount);
  }

  /**
   * Validate command structure
   */
  async validateCommands() {
    const issues = [];

    for (const [categoryName, categoryMetadata] of this.metadata) {
      for (const metadata of categoryMetadata.values()) {
        try {
          const commands = await metadata.load();

          for (const [name, command] of commands) {
            if (!command.cmd || !Array.isArray(command.cmd)) {
              issues.push(`Invalid cmd array in ${categoryName}/${metadata.fileName}/${name}`);
            }

            if (!command.run || typeof command.run !== 'function') {
              issues.push(
                `Missing or invalid run function in ${categoryName}/${metadata.fileName}/${name}`,
              );
            }

            if (!command.desc) {
              issues.push(`Missing description in ${categoryName}/${metadata.fileName}/${name}`);
            }
          }
        } catch (error) {
          issues.push(
            `Failed to load ${categoryName}/${metadata.fileName}: ${getErrorMessage(error)}`,
          );
        }
      }
    }

    return {
      valid: issues.length === 0,
      issues,
    };
  }
}

// Register as singleton
container.singleton('commandRegistry', () => new CommandRegistry());
