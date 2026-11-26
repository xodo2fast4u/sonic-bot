import pino from 'pino';
import { createRequire } from 'module';
import { getEnvironmentProfile } from '../config/config-manager.js';

const require = createRequire(import.meta.url);

const logLevel = getEnvironmentProfile().logLevel;

/** @param {import('pino').LoggerOptions} [options] */
export const createPinoLoggerWithStreams = (options = {}) => {
  const level = options.level || logLevel;
  const fileStream = pino.destination({ dest: './sonic-logs.txt', sync: true });
  const streams = [{ level, stream: fileStream }];

  try {
    const prettyStream = require('pino-pretty')({
      colorize: true,
      translateTime: 'SYS:standard',
      ignore: 'pid,hostname',
    });
    streams.unshift({ level, stream: prettyStream });
  } catch (error) {
    void error;
  }

  return pino({ ...options, level }, pino.multistream(streams));
};

const fileLogger = createPinoLoggerWithStreams({ level: logLevel });

/** @typedef {'fatal'|'error'|'warn'|'info'|'debug'|'trace'} LogLevel */

/** @param {import('pino').Logger} target @param {LogLevel} level @param {unknown} value @param {unknown[]} args */
const write = (target, level, value, args) => {
  /** @type {Record<string, unknown>} */
  const fields = {};
  /** @type {string|undefined} */
  let message = typeof value === 'string' ? value : undefined;
  const values = typeof value === 'string' ? args : [value, ...args];

  for (const item of values) {
    if (item instanceof Error) {
      fields['err'] = item;
    } else if (item !== null && typeof item === 'object') {
      Object.assign(fields, item);
    } else if (typeof item === 'string') {
      message = message ? `${message} ${item}` : item;
    }
  }

  switch (level) {
    case 'fatal':
      target.fatal(fields, message);
      break;
    case 'error':
      target.error(fields, message);
      break;
    case 'warn':
      target.warn(fields, message);
      break;
    case 'info':
      target.info(fields, message);
      break;
    case 'debug':
      target.debug(fields, message);
      break;
    case 'trace':
      target.trace(fields, message);
      break;
  }
};

/** @param {import('pino').Logger} target */
const createLogger = (target) => ({
  level: logLevel,
  /** @param {unknown} value @param {...unknown} args */
  info: (value, ...args) => write(target, 'info', value, args),
  /** @param {unknown} value @param {...unknown} args */
  error: (value, ...args) => write(target, 'error', value, args),
  /** @param {unknown} value @param {...unknown} args */
  fatal: (value, ...args) => write(target, 'fatal', value, args),
  /** @param {unknown} value @param {...unknown} args */
  warn: (value, ...args) => write(target, 'warn', value, args),
  /** @param {unknown} value @param {...unknown} args */
  trace: (value, ...args) => write(target, 'trace', value, args),
  /** @param {unknown} value @param {...unknown} args */
  debug: (value, ...args) => write(target, 'debug', value, args),
  /** @param {Record<string, unknown>} opts */
  child: (opts) => createLogger(target.child(opts)),
});

/* Preserve structured payloads for both application and Baileys log calls. */
const logger = createLogger(fileLogger);

export default logger;
