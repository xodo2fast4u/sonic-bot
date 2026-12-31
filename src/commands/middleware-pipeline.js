import { readFileSync } from 'fs';
import { areJidsSameUser } from 'baileys';
import { container } from '../core/container.js';
import { PermissionError, CooldownError } from '../core/errors.js';
import { getErrorMessage } from '../utils/error-message.js';
import { jid, resolveSender, send } from '../utils/utils.js';
import { awardCommandXp, updateDisplayName } from '../database/database.js';
import { getMode, isGroupAdminOnly, shouldProcessCommand } from '../services/mode-service.js';

const levelUpImage = readFileSync(new URL('../assets/sonic-leveled-up.png', import.meta.url));

/** Commands that must remain reachable for owners to change/view mode in any operating mode. */
const MODE_COMMAND_ALIASES = new Set(['mode', 'botmode', 'modestatus', 'botmodestatus']);

export class MiddlewareContext {
  /**
   * @param {import('../../types/index.js').CommandHelpers} helpers
   * @param {string[]} args
   * @param {import('../../types/index.js').Command} command
   * @param {string} user
   * @param {import('../../types/index.js').WhatsAppMessage} message
   */
  constructor(helpers, args, command, user, message) {
    this.helpers = helpers;
    this.args = args;
    this.command = command;
    this.user = user;
    this.message = message;
    this.correlationId = this.generateCorrelationId();
    this.startTime = Date.now();
    this.data = new Map();
    this.stopped = false;
    /** @type {unknown} */
    this.result = null;
  }

  generateCorrelationId() {
    return `cmd_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  /** @param {unknown} [result] */
  stop(result = null) {
    this.stopped = true;
    this.result = result;
  }

  /** @param {string} key @param {unknown} value */
  set(key, value) {
    this.data.set(key, value);
  }

  /** @param {string} key */
  get(key) {
    return this.data.get(key);
  }

  /** @param {string} key */
  has(key) {
    return this.data.has(key);
  }
}

export class MiddlewarePipeline {
  constructor() {
    /** @type {((context: MiddlewareContext) => Promise<void>)[]} */
    this.middlewares = [];
    this.logger = null;
    this.cooldownManager = null;
    this.utils = null;
    this.configManager = null;
    this.rateLimitBuckets = new Map();
    this.initialized = false;
  }

  async initialize() {
    if (this.initialized) return;

    this.logger = container.resolve('logger');
    this.cooldownManager = container.resolve('cooldownManager');
    this.utils = container.resolve('utils');
    this.configManager = container.resolve('configManager');

    await this.registerDefaults();
    this.initialized = true;
  }

  /** @param {(context: MiddlewareContext) => Promise<void>} middleware */
  use(middleware) {
    this.middlewares.push(middleware);
    return this;
  }

  /** @param {MiddlewareContext} context */
  async execute(context) {
    const timer = this.logger.timer('middleware:pipeline');

    try {
      for (const middleware of this.middlewares) {
        if (context.stopped) {
          break;
        }

        await middleware(context);
      }

      if (!context.stopped) {
        const commandTimer = this.logger.timer(`command:${context.command.cmd[0]}`);

        try {
          const commandRunner = context.get('commandRunner') || context.command.run;
          await commandRunner(context.helpers, context.args);
          commandTimer.end(true, { user: context.user });

          updateDisplayName(context.user, context.message?.pushName || '');

          this.logger.info('Command executed successfully', {
            command: context.command.cmd[0],
            user: context.user,
            duration: Date.now() - context.startTime,
            correlationId: context.correlationId,
          });

          try {
            const randomXp = Math.floor(Math.random() * 16) + 10;
            const pushName = context.message?.pushName || '';
            const xpResult = awardCommandXp(context.user, randomXp, pushName);

            if (xpResult?.leveledUp && xpResult?.shouldNotify && xpResult.character) {
              const char = xpResult.character;
              const userDigits = jid.fromUser(context.user);
              const remoteJid = context.message?.key?.remoteJid;
              if (!remoteJid) throw new Error('Cannot send a level-up notice without a remote JID');
              const levelUpMsg = `
🎉 *LEVEL UP!*
👤 @${userDigits} reached *Level ${xpResult.newLevel}*!

❤️ Max HP: *${char.displayMaxHp || char.max_hp}* (+20)
⚔️ Attack: *${char.displayAttack || char.attack}*
🛡️ Defense: *${char.displayDefense || char.defense}*
✨ Magic: *${char.displayMagicalPower || char.magical_power}* (${char.magical_power_name})`.trim();
              await send.viewOnceImage(
                context.helpers.sonic,
                remoteJid,
                levelUpImage,
                levelUpMsg,
                [context.user],
                context.message,
              );
            }
          } catch (xpErr) {
            this.logger.debug('Failed to award command XP:', getErrorMessage(xpErr));
          }
        } catch (error) {
          commandTimer.end(false, { user: context.user, error: getErrorMessage(error) });
          throw error;
        }
      }

      timer.end(true, {
        command: context.command.cmd[0],
        user: context.user,
        stopped: context.stopped,
      });

      return context.result;
    } catch (error) {
      timer.end(false, {
        command: context.command.cmd[0],
        user: context.user,
        error: getErrorMessage(error),
      });

      await this.handleError(/** @type {Error} */ (error), context);
      throw error;
    }
  }

  /** @param {Error} error @param {MiddlewareContext} context */
  async handleError(error, context) {
    this.logger.error('Middleware pipeline error', {
      error: getErrorMessage(error),
      command: context.command.cmd[0],
      user: context.user,
      correlationId: context.correlationId,
    });

    if ('getUserMessage' in error && typeof error.getUserMessage === 'function') {
      await context.helpers.text(error.getUserMessage());
    } else {
      await context.helpers.text('❌ An error occurred while processing your command.');
    }
  }

  async registerDefaults() {
    this.use(this.createAuthenticationMiddleware());

    this.use(this.createOperatingModeMiddleware());

    this.use(this.createPermissionMiddleware());

    this.use(this.createCooldownMiddleware());

    this.use(this.createRateLimitMiddleware());

    this.use(this.createLoggingMiddleware());

    this.use(this.createMetricsMiddleware());
  }

  createOperatingModeMiddleware() {
    return /** @type {(context: MiddlewareContext) => Promise<void>} */ (
      async (context) => {
        const aliases = context.command?.cmd || [];
        const isModeCommand = aliases.some((alias) => MODE_COMMAND_ALIASES.has(alias));
        const isStatusCommand = aliases.some((alias) => ['modestatus'].includes(alias));
        const firstArg = (context.args?.[0] || '').toLowerCase();
        const isModeStatusOnly =
          isModeCommand &&
          (!firstArg || ['status', 'show', 'current', 'help', '?'].includes(firstArg));

        if (
          isStatusCommand ||
          isModeStatusOnly ||
          (isModeCommand &&
            this.utils.isOwner(context.user, context.helpers?.sonic, context.message))
        ) {
          context.set('modeChecked', true);
          return;
        }

        const chatJid = context.message?.key?.remoteJid;
        const inGroup = Boolean(chatJid && jid.isGroup(chatJid));
        const mode = getMode();
        const needsAdminCheck =
          inGroup && (mode === 'admin' || isGroupAdminOnly(/** @type {string} */ (chatJid)));

        let isGroupAdmin = false;
        if (needsAdminCheck) {
          isGroupAdmin = await this.checkAdminPermissions(
            context.user,
            context.message,
            context.helpers.sonic,
          );
        }

        const decision = shouldProcessCommand({
          user: context.user,
          chatJid,
          isGroupAdmin,
        });

        if (!decision.allowed) {
          // Silent ignore - avoids spam in restricted chats.
          this.logger?.debug('Command blocked by operating mode', {
            mode,
            reason: decision.reason,
            user: context.user,
            chatJid,
            command: context.command.cmd[0],
          });
          context.stop();
          return;
        }

        context.set('modeChecked', true);
        context.set('operatingMode', mode);
      }
    );
  }

  createAuthenticationMiddleware() {
    return /** @type {(context: MiddlewareContext) => Promise<void>} */ (
      async (context) => {
        if (!context.user) {
          context.stop();
          await context.helpers.text('❌ Unable to identify user.');
          return;
        }

        context.set('authenticated', true);
      }
    );
  }

  createPermissionMiddleware() {
    return /** @type {(context: MiddlewareContext) => Promise<void>} */ (
      async (context) => {
        const command = context.command;

        if (
          command.ownerOnly &&
          !this.utils.isOwner(context.user, context.helpers?.sonic, context.message)
        ) {
          context.stop(
            new PermissionError(
              'This command is restricted to the bot owner',
              context.user,
              /** @type {string | null} */ ('owner'),
            ),
          );
          await context.helpers.text('👑 This command is only available to the bot owner.');
          return;
        }

        if (command.adminOnly) {
          const isAdmin = await this.checkAdminPermissions(
            context.user,
            context.message,
            context.helpers.sonic,
          );

          if (!isAdmin) {
            context.stop(
              new PermissionError(
                'This command requires admin permissions',
                context.user,
                /** @type {string | null} */ ('admin'),
              ),
            );
            await context.helpers.text('👑 This command requires admin privileges.');
            return;
          }
        }

        context.set('authorized', true);
      }
    );
  }

  createCooldownMiddleware() {
    return /** @type {(context: MiddlewareContext) => Promise<void>} */ (
      async (context) => {
        const command = context.command;
        const user = context.user;

        const globalCooldown = this.cooldownManager.checkGlobalCooldown(user);
        if (!globalCooldown.allowed) {
          context.stop(new CooldownError('global', globalCooldown.remaining));
          await context.helpers.text(
            `⏱️ Please slow down and wait ${Math.ceil(globalCooldown.remaining / 1000)} seconds.`,
          );
          return;
        }

        if (command.cooldown) {
          const cooldown = this.cooldownManager.checkCommandCooldown(
            user,
            command.cmd[0] ?? 'unknown',
            command.cooldown,
          );

          if (!cooldown.allowed) {
            context.stop(new CooldownError(command.cmd[0] ?? 'unknown', cooldown.remaining));
            await context.helpers.text(
              `⏱️ Please wait ${Math.ceil(cooldown.remaining / 1000)} seconds before using this command again.`,
            );
            return;
          }
        }

        context.set('cooldownChecked', true);
      }
    );
  }

  createRateLimitMiddleware() {
    return /** @type {(context: MiddlewareContext) => Promise<void>} */ (
      async (context) => {
        const user = context.user;
        const chatId = context.message?.key?.remoteJid;
        const window = this.configManager.constant('RATE_LIMIT_WINDOW');
        const maxRequests = this.configManager.constant('RATE_LIMIT_MAX_REQUESTS');

        const rateLimitKey = `ratelimit:${user}:${chatId}`;
        const now = Date.now();
        const previous = this.rateLimitBuckets.get(rateLimitKey);

        if (!previous || now - previous.windowStart >= window) {
          this.rateLimitBuckets.set(rateLimitKey, { windowStart: now, count: 1 });
          context.set(rateLimitKey, now);
          context.set('rateLimited', false);
          return;
        }

        previous.count += 1;

        if (previous.count > maxRequests) {
          context.stop(new Error('Rate limit exceeded'));
          await context.helpers.text('⏱️ Rate limit exceeded. Please wait before trying again.');
          return;
        }

        context.set(rateLimitKey, now);
        context.set('rateLimited', false);
      }
    );
  }

  createLoggingMiddleware() {
    return /** @type {(context: MiddlewareContext) => Promise<void>} */ (
      async (context) => {
        this.logger.info('Command processing started', {
          command: context.command.cmd[0],
          user: context.user,
          args: context.args,
          correlationId: context.correlationId,
        });

        const originalText = context.helpers.text;

        context.helpers.text = async (/** @type {string} */ message) => {
          this.logger.debug('Command response', {
            command: context.command.cmd[0],
            user: context.user,
            message: message.substring(0, 200),
            correlationId: context.correlationId,
          });

          return await originalText(message);
        };

        context.set('logged', true);
      }
    );
  }

  createMetricsMiddleware() {
    return /** @type {(context: MiddlewareContext) => Promise<void>} */ (
      async (context) => {
        const startTime = Date.now();

        context.set('metricsStart', startTime);

        const originalRun = context.command.run;
        const wrappedRun = async (
          /** @type {import('../../types/index.js').CommandHelpers} */ helpers,
          /** @type {string[]} */ cmdArgs,
        ) => {
          try {
            const result = await originalRun(helpers, cmdArgs);

            const duration = Date.now() - startTime;

            this.logger.logPerformance(`command:${context.command.cmd[0]}`, duration, true, {
              user: context.user,
              argsCount: context.args.length,
            });

            return result;
          } catch (error) {
            const duration = Date.now() - startTime;

            this.logger.logPerformance(`command:${context.command.cmd[0]}`, duration, false, {
              user: context.user,
              argsCount: context.args.length,
            });

            throw error;
          }
        };

        context.set('commandRunner', wrappedRun);
      }
    );
  }

  /**
   * @param {string} user
   * @param {import('../../types/index.js').WhatsAppMessage} message
   * @param {import('baileys').WASocket} [sonic]
   */
  async checkAdminPermissions(user, message, sonic) {
    if (this.utils.isOwner(user, sonic, message)) {
      return true;
    }

    const groupJid = message?.key?.remoteJid;
    if (!groupJid || !jid.isGroup(groupJid) || !sonic) {
      return false;
    }

    const sender = resolveSender(message);
    const metadata = await sonic.groupMetadata(groupJid);
    const adminIds = metadata.participants
      .filter((participant) => participant.admin)
      .map((participant) => participant.id)
      .filter((id) => typeof id === 'string');

    return adminIds.some(
      (/** @type {string} */ id) =>
        (typeof sender === 'string' && areJidsSameUser(id, sender)) ||
        areJidsSameUser(id, user) ||
        jid.fromUser(id) === jid.fromUser(sender),
    );
  }

  getStats() {
    return {
      middlewareCount: this.middlewares.length,
      middlewares: this.middlewares.map((m, index) => ({
        index,
        name: m.name || 'anonymous',
      })),
    };
  }

  clear() {
    this.middlewares = [];
    this.logger?.info('Middleware pipeline cleared');
  }
}

container.singleton('middlewarePipeline', () => new MiddlewarePipeline());
