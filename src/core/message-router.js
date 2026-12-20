import { extractMessageContent } from 'baileys';
import { EventEmitter } from 'events';
import { container } from './container.js';
import { config as botConfig } from '../config/config.js';
import { MiddlewareContext } from '../commands/middleware-pipeline.js';
import '../commands/command-registry.js';
import '../commands/middleware-pipeline.js';
import { getErrorMessage } from '../utils/error-message.js';
import { isOwner, jid, send } from '../utils/utils.js';
import { isUserBanned } from '../services/ban-service.js';

/**
 * @typedef {import('../../types/index.js').Command} RouterCommand
 * @typedef {{
 *   initialize?: () => Promise<void>,
 *   get: (name: string) => Promise<RouterCommand|undefined>,
 *   commands?: Map<string, RouterCommand>
 * }} RouterCommandRegistry
 * @typedef {{
 *   initialize?: () => Promise<void>,
 *   middlewares: Array<(context: import('../commands/middleware-pipeline.js').MiddlewareContext) => Promise<void>>,
 *   execute: (context: import('../commands/middleware-pipeline.js').MiddlewareContext) => Promise<unknown>
 * }} RouterMiddlewarePipeline
 * @typedef {{ initialize?: () => Promise<void> }} RouterCooldownManager
 * @typedef {{
 *   info: (message: string, data?: Record<string, unknown>) => void,
 *   error: (message: string, data?: unknown) => void,
 *   withCorrelationId?: <T>(id: string, callback: () => Promise<T>) => Promise<T>
 * }} RouterLogger
 */

/**
 * @template T
 * @param {T|null} dependency
 * @param {string} name
 * @returns {T}
 */
function requireDependency(dependency, name) {
  if (!dependency) {
    throw new Error(`Message router dependency '${name}' is not initialized`);
  }
  return dependency;
}

export class MessageRouter extends EventEmitter {
  /** @param {{ commandRegistry?: RouterCommandRegistry, middlewarePipeline?: RouterMiddlewarePipeline }} [options] */
  constructor(options = {}) {
    super();
    /** @type {Array<(context: import('../commands/middleware-pipeline.js').MiddlewareContext) => Promise<boolean|void>>} */
    this.middlewares = [];
    /** @type {RouterCommandRegistry|null} */
    this.commandRegistry = options.commandRegistry || null;
    /** @type {RouterMiddlewarePipeline|null} */
    this.middlewarePipeline = options.middlewarePipeline || null;
    /** @type {RouterCooldownManager|null} */
    this.cooldownManager = null;
    /** @type {RouterLogger|null} */
    this.logger = null;
    this.initialized = false;
  }

  async initialize() {
    if (this.initialized) return;

    this.cooldownManager = container.resolve('cooldownManager');
    this.logger = container.resolve('logger');
    this.commandRegistry ||= container.resolve('commandRegistry');
    this.middlewarePipeline ||= container.resolve('middlewarePipeline');

    await requireDependency(this.cooldownManager, 'cooldownManager').initialize?.();
    await requireDependency(this.commandRegistry, 'commandRegistry').initialize?.();
    await requireDependency(this.middlewarePipeline, 'middlewarePipeline').initialize?.();

    this.middlewares = requireDependency(this.middlewarePipeline, 'middlewarePipeline').middlewares;
    this.initialized = true;
    requireDependency(this.logger, 'logger').info('MessageRouter initialized');
  }

  /** @param {(context: import('../commands/middleware-pipeline.js').MiddlewareContext) => Promise<boolean|void>} middleware */
  use(middleware) {
    this.middlewares.push(middleware);
    return this;
  }

  /** @param {import('baileys').WASocket} sonic @param {import('../../types/index.js').WhatsAppMessage} msg */
  async processMessage(sonic, msg) {
    await this.initialize();

    const context = {
      sonic,
      msg,
      timestamp: Date.now(),
      correlationId: this.generateCorrelationId(),
    };

    try {
      const process = () => this.processCommand(context);
      const logger = requireDependency(this.logger, 'logger');
      if (typeof logger.withCorrelationId === 'function') {
        await logger.withCorrelationId(context.correlationId, process);
      } else {
        await process();
      }
    } catch (error) {
      this.handleError(error, context);
    }
  }

  /** @param {{ sonic: import('baileys').WASocket; msg: import('../../types/index.js').WhatsAppMessage; correlationId: string }} context */
  async processCommand(context) {
    const { sonic, msg, correlationId } = context;

    if (!msg.message || !msg.key.remoteJid || jid.isStatus(msg.key.remoteJid)) {
      return;
    }

    const text = await this.extractText(msg);
    if (!text || !text.startsWith(this.getPrefix())) {
      return;
    }

    const [cmdName, ...args] = this.parseCommand(text);
    if (!cmdName) {
      return;
    }

    const sender = this.resolveSender(msg, sonic);
    if (isUserBanned(sender) && !isOwner(sender, sonic, msg)) {
      return;
    }

    const command = await requireDependency(this.commandRegistry, 'commandRegistry').get(
      cmdName.toLowerCase(),
    );
    if (!command) {
      return;
    }

    const helpers = this.createHelpers(sonic, msg);
    const middlewareContext = new MiddlewareContext(helpers, args, command, sender, msg);
    middlewareContext.correlationId = correlationId;
    middlewareContext.set('commandName', cmdName);

    try {
      await requireDependency(this.middlewarePipeline, 'middlewarePipeline').execute(
        middlewareContext,
      );
      if (!middlewareContext.stopped) {
        this.emit('command:executed', {
          command: cmdName,
          sender,
          correlationId,
        });
      }
    } catch (error) {
      requireDependency(this.logger, 'logger').error(`Command execution failed [${cmdName}]:`, {
        error: getErrorMessage(error),
      });
      await this.sendError(sonic, msg, error);
      this.emit('command:error', {
        command: cmdName,
        error,
        sender,
        correlationId,
      });
    }
  }

  /** @param {import('../../types/index.js').WhatsAppMessage} msg */
  async extractText(msg) {
    const rawMessage = msg.message || {};
    const rawText =
      rawMessage.conversation ||
      rawMessage.extendedTextMessage?.text ||
      rawMessage.imageMessage?.caption ||
      rawMessage.videoMessage?.caption;

    if (rawText) return rawText;

    const m = extractMessageContent(msg.message);
    return (
      m?.conversation ||
      m?.extendedTextMessage?.text ||
      m?.imageMessage?.caption ||
      m?.videoMessage?.caption ||
      ''
    );
  }

  /** @param {string} text @returns {string[]} */
  parseCommand(text) {
    const prefix = this.getPrefix();
    const commandText = text.slice(prefix.length).trim();
    return Array.from(
      commandText.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g),
      (match) => /** @type {string} */ (match[1] ?? match[2] ?? match[3]),
    );
  }

  getPrefix() {
    return botConfig.prefix;
  }

  /** @param {import('../../types/index.js').WhatsAppMessage} msg @param {import('baileys').WASocket} [sonic] */
  resolveSender(msg, sonic) {
    const sender = jid.getSender(msg, sonic) || msg.key.participant || msg.key.remoteJid;
    return typeof sender === 'string' ? sender : '';
  }

  /** @param {import('baileys').WASocket} sonic @param {import('../../types/index.js').WhatsAppMessage} msg */
  createHelpers(sonic, msg) {
    return {
      /** @param {string} message */
      text: async (message) => {
        await send.text(sonic, msg, message);
      },
      /** @param {string} text @param {string[]} mentions */
      mention: async (text, mentions) => {
        await send.mention(sonic, msg, text, mentions);
      },
      /** @param {string} displayName @param {string[]} phoneNumbers */
      contact: async (displayName, phoneNumbers) => {
        await send.contact(sonic, msg, displayName, phoneNumbers);
      },
      /** @param {string} emoji @param {import('baileys').WAMessageKey} [key] */
      react: async (emoji, key) => {
        await send.react(sonic, msg, emoji, key);
      },
      /** @param {import('baileys').WAMessageKey} key @param {string} text */
      edit: async (key, text) => {
        await send.edit(sonic, msg, key, text);
      },
      /** @param {string|Buffer} source @param {string} [caption] @param {string} [mimetype] @param {string[]} [mentions] */
      image: async (source, caption, mimetype, mentions) => {
        await send.image(sonic, msg, source, caption, mimetype, mentions);
      },
      /** @param {Buffer} sticker */
      sticker: async (sticker) => {
        await send.sticker(sonic, msg, sticker);
      },
      /** @param {Buffer} audio @param {Uint8Array} waveform @param {number} seconds */
      voice: async (audio, waveform, seconds) => {
        await send.voice(sonic, msg, audio, waveform, seconds);
      },
      sonic,
      msg,
    };
  }

  /** @param {import('baileys').WASocket} sonic @param {import('../../types/index.js').WhatsAppMessage} msg @param {unknown} error */
  async sendError(sonic, msg, error) {
    await send.text(sonic, msg, `❌ Error: ${getErrorMessage(error)}`);
  }

  /** @param {unknown} error @param {{ correlationId: string; msg: import('../../types/index.js').WhatsAppMessage }} context */
  handleError(error, context) {
    this.logger?.error('Message routing error:', {
      error: getErrorMessage(error),
      correlationId: context.correlationId,
      messageId: context.msg.key.id,
    });

    this.emit('router:error', { error, context });
  }

  generateCorrelationId() {
    return `msg_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  getStats() {
    return {
      middlewareCount: this.middlewares.length,
      registeredCommands: this.commandRegistry?.commands?.size || 0,
      uptime: process.uptime(),
    };
  }
}

container.singleton('messageRouter', () => new MessageRouter());
