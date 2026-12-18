import { appendFileSync } from 'node:fs';
import { getEnvironmentProfile } from '../config/config-manager.js';

/** @typedef {'fatal'|'error'|'warn'|'info'|'debug'|'trace'} LogLevel */
/** @typedef {{level?:LogLevel|string,formatters?:{log?:((object:Record<string,unknown>)=>Record<string,unknown>)}}} LoggerOptions */

const LEVEL_VALUES = { fatal: 60, error: 50, warn: 40, info: 30, debug: 20, trace: 10 };
const logLevel = getEnvironmentProfile().logLevel;
let stdoutAvailable = true;
let stderrAvailable = true;

/** @param {NodeJS.WriteStream} stream @param {NodeJS.ErrnoException} error */
const handleOutputError = (stream, error) => {
  if (error.code === 'EPIPE') {
    if (stream === process.stdout) stdoutAvailable = false;
    else stderrAvailable = false;
    return;
  }

  process.nextTick(() => {
    throw error;
  });
};

process.stdout.on('error', (error) => handleOutputError(process.stdout, error));
process.stderr.on('error', (error) => handleOutputError(process.stderr, error));

/** @param {string} line @param {boolean} isError */
const writeTerminal = (line, isError) => {
  const stream = isError ? process.stderr : process.stdout;
  if ((isError && !stderrAvailable) || (!isError && !stdoutAvailable)) return;
  if (stream.destroyed || !stream.writable) return;

  try {
    stream.write(`${line}\n`);
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'EPIPE') {
      if (isError) stderrAvailable = false;
      else stdoutAvailable = false;
      return;
    }
    throw error;
  }
};

/** @param {unknown} value @returns {Record<string, unknown>} */
const toFields = (value) => {
  if (value instanceof Error) {
    return { error: { name: value.name, message: value.message, stack: value.stack } };
  }
  if (typeof value === 'object' && value !== null) {
    return /** @type {Record<string, unknown>} */ (value);
  }
  return {};
};

/** @param {unknown} value @returns {string} */
const stringifyValue = (value) => {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return value.stack || value.message;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
};

/** @param {LogLevel} level @param {Record<string, unknown>} fields @param {string|undefined} message @param {LoggerOptions} options */
const writeLog = (level, fields, message, options) => {
  const threshold = options.level || logLevel;
  if (LEVEL_VALUES[level] < LEVEL_VALUES[/** @type {LogLevel} */ (threshold)]) return;

  const formatted = options.formatters?.log ? options.formatters.log({ ...fields }) : { ...fields };
  const record = {
    level,
    time: new Date().toISOString(),
    ...formatted,
    ...(message ? { msg: message } : {}),
  };

  try {
    appendFileSync('./sonic-logs.txt', `${JSON.stringify(record)}\n`, 'utf8');
  } catch {
    // Logging must not interrupt bot behavior if the log file is unavailable.
  }

  const colors = {
    fatal: '\u001b[35m',
    error: '\u001b[31m',
    warn: '\u001b[33m',
    info: '\u001b[32m',
    debug: '\u001b[36m',
    trace: '\u001b[90m',
  };
  const reset = '\u001b[0m';
  const detail = Object.keys(formatted).length ? ` ${stringifyValue(formatted)}` : '';
  const line = `${record.time} ${colors[level]}${level.toUpperCase()}${reset} ${message || ''}${detail}`;
  writeTerminal(line, level === 'error' || level === 'fatal');
};

class SonicLogger {
  /** @param {LoggerOptions} [options] @param {Record<string, unknown>} [bindings] */
  constructor(options = {}, bindings = {}) {
    this.options = options;
    this.bindings = bindings;
    this.level = typeof options.level === 'string' ? options.level : logLevel;
  }

  /** @param {LogLevel} level @param {unknown} value @param {unknown[]} args */
  log(level, value, args) {
    const fields = { ...this.bindings, ...toFields(value) };
    /** @type {string|undefined} */
    let message;
    let remainingArgs = args;

    if (typeof value === 'string') {
      message = value;
    } else if (remainingArgs.length > 0 && typeof remainingArgs[0] === 'string') {
      message = remainingArgs[0];
      remainingArgs = remainingArgs.slice(1);
    }

    if (!message && remainingArgs.length === 1 && typeof remainingArgs[0] === 'string') {
      message = remainingArgs[0];
    }

    for (const arg of remainingArgs) {
      if (typeof arg === 'string') message = message ? `${message} ${arg}` : arg;
      else if (arg instanceof Error)
        fields['err'] = { name: arg.name, message: arg.message, stack: arg.stack };
      else Object.assign(fields, toFields(arg));
    }

    writeLog(level, fields, message, this.options);
  }

  /** @param {unknown} value @param {...unknown} args */ fatal(value, ...args) {
    this.log('fatal', value, args);
  }
  /** @param {unknown} value @param {...unknown} args */ error(value, ...args) {
    this.log('error', value, args);
  }
  /** @param {unknown} value @param {...unknown} args */ warn(value, ...args) {
    this.log('warn', value, args);
  }
  /** @param {unknown} value @param {...unknown} args */ info(value, ...args) {
    this.log('info', value, args);
  }
  /** @param {unknown} value @param {...unknown} args */ debug(value, ...args) {
    this.log('debug', value, args);
  }
  /** @param {unknown} value @param {...unknown} args */ trace(value, ...args) {
    this.log('trace', value, args);
  }

  /** @param {Record<string, unknown>} bindings @returns {SonicLogger} */
  child(bindings) {
    return new SonicLogger(this.options, { ...this.bindings, ...bindings });
  }
}

/** Compatibility export for existing enhanced-logger code. @param {LoggerOptions} [options] @returns {SonicLogger} */
export const createPinoLoggerWithStreams = (options = {}) => new SonicLogger(options);

const fileLogger = createPinoLoggerWithStreams({ level: logLevel });

/** @param {SonicLogger} target @param {LogLevel} level @param {unknown} value @param {unknown[]} args */
const write = (target, level, value, args) => {
  /** @type {Record<string, unknown>} */
  const fields = {};
  /** @type {string|undefined} */
  let message = typeof value === 'string' ? value : undefined;
  const values = typeof value === 'string' ? args : [value, ...args];

  for (const item of values) {
    if (item instanceof Error) {
      fields['err'] = { name: item.name, message: item.message, stack: item.stack };
    } else if (item !== null && typeof item === 'object') {
      Object.assign(fields, item);
    } else if (typeof item === 'string') {
      message = message ? `${message} ${item}` : item;
    }
  }

  target[level](fields, message);
};

/** @param {SonicLogger} target */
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

const logger = createLogger(fileLogger);

export default logger;
