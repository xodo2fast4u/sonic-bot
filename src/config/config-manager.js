import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';
import { container } from '../core/container.js';

/** @typedef {import('../../types/index.d.ts').ValidationRule} ValidationRule */
/** @typedef {import('../../types/index.d.ts').ValidationSchema} ValidationSchema */

/** @type {ValidationSchema} */
const CONFIG_SCHEMA = {
  prefix: {
    type: 'string',
    required: true,
    minLength: 1,
    maxLength: 10,
    default: '!',
  },
  ownerNumber: {
    type: 'string',
    required: false,
    pattern: /^[0-9+,\s]+$/,
  },
  botName: {
    type: 'string',
    required: true,
    minLength: 1,
    maxLength: 50,
    default: 'Sonic',
  },
  version: {
    type: 'string',
    required: true,
    pattern: /^\d+\.\d+\.\d+$/,
    default: '4.5.0',
  },
  authDir: {
    type: 'string',
    required: true,
    default: 'sonic_session.db',
  },
  environment: {
    type: 'string',
    required: true,
    enum: ['development', 'production', 'test'],
    default: 'development',
  },
  logLevel: {
    type: 'string',
    required: true,
    enum: ['fatal', 'error', 'warn', 'info', 'debug', 'trace'],
    default: 'info',
  },
};

export const CONSTANTS = Object.freeze({
  DB_CONNECTION_TIMEOUT: 30000,
  DB_MAX_CONNECTIONS: 10,
  DB_QUERY_TIMEOUT: 10000,

  COOLDOWN_GLOBAL_DURATION: 1000,
  COOLDOWN_WARN_THRESHOLD: 3,
  COOLDOWN_IGNORE_THRESHOLD: 5,

  DAILY_COOLDOWN: 86400000, // 24 hours
  WORK_COOLDOWN: 3600000, // 1 hour
  BEG_COOLDOWN: 300000, // 5 minutes

  JOB_MIN_PAYOUT: 15,
  JOB_MAX_PAYOUT: 250,

  MAX_MESSAGE_LENGTH: 4096,
  MAX_MENTIONS: 5,

  CACHE_TTL_USER: 300000, // 5 minutes
  CACHE_TTL_COMMANDS: 600000, // 10 minutes
  CACHE_TTL_PERMISSIONS: 900000, // 15 minutes

  MAX_CONCURRENT_COMMANDS: 10,
  COMMAND_TIMEOUT: 30000,

  RATE_LIMIT_WINDOW: 60000, // 1 minute
  RATE_LIMIT_MAX_REQUESTS: 30,
});

const ENVIRONMENT_CONFIGS = {
  development: {
    logLevel: 'debug',
    dbPath: './src/data/sonic_dev.db',
    enableDebugCommands: true,
    enableHotReload: true,
  },
  production: {
    logLevel: 'info',
    dbPath: './src/data/sonic_database.db',
    enableDebugCommands: false,
    enableHotReload: false,
  },
  test: {
    logLevel: 'error',
    dbPath: ':memory:',
    enableDebugCommands: true,
    enableHotReload: false,
  },
};

/**
 * @param {string} [environment]
 */
export const getEnvironmentProfile = (environment = process.env['NODE_ENV'] || 'production') => {
  if (!(environment in ENVIRONMENT_CONFIGS)) {
    throw new Error(`Invalid NODE_ENV: ${environment}`);
  }

  return {
    environment,
    ...ENVIRONMENT_CONFIGS[/** @type {keyof typeof ENVIRONMENT_CONFIGS} */ (environment)],
  };
};

class ConfigValidator {
  /**
   * @param {Record<string, unknown>} config
   * @param {ValidationSchema} [schema]
   */
  static validate(config, schema = CONFIG_SCHEMA) {
    const errors = [];
    /** @type {Record<string, unknown>} */
    const validated = {};

    for (const [key, rules] of Object.entries(schema)) {
      const value = config[key];
      const finalValue =
        value !== undefined && value !== null
          ? value
          : 'default' in rules
            ? rules.default
            : undefined;

      if ('required' in rules && rules.required && finalValue === undefined) {
        errors.push(`Missing required field: ${key}`);
        continue;
      }

      if (
        finalValue !== undefined &&
        'type' in rules &&
        rules.type &&
        typeof finalValue !== rules.type
      ) {
        errors.push(`Invalid type for ${key}: expected ${rules.type}, got ${typeof finalValue}`);
        continue;
      }

      if (typeof finalValue === 'string') {
        if ('minLength' in rules && rules.minLength && finalValue.length < rules.minLength) {
          errors.push(`${key} must be at least ${rules.minLength} characters`);
          continue;
        }
        if ('maxLength' in rules && rules.maxLength && finalValue.length > rules.maxLength) {
          errors.push(`${key} must be at most ${rules.maxLength} characters`);
          continue;
        }
        if ('pattern' in rules && rules.pattern && !rules.pattern.test(finalValue)) {
          errors.push(`Invalid format for ${key}`);
          continue;
        }
        if ('enum' in rules && rules.enum && !rules.enum.includes(finalValue)) {
          errors.push(`${key} must be one of: ${rules.enum.join(', ')}`);
          continue;
        }
      }

      validated[key] = finalValue;
    }

    return { valid: errors.length === 0, errors, config: validated };
  }
}

export class ConfigManager {
  constructor() {
    /** @type {Record<string, unknown>|null} */
    this.config = null;
    /** @type {Record<string, unknown>|null} */
    this.envConfig = null;
    /** @type {typeof import('../utils/logger.js').default|null} */
    this.logger = null;
  }

  async initialize() {
    const logger = /** @type {typeof import('../utils/logger.js').default} */ (
      container.resolve('logger')
    );
    this.logger = logger;

    const envConfig = this.loadEnvironmentConfig();

    const validation = ConfigValidator.validate(envConfig);

    if (!validation.valid) {
      throw new Error(`Configuration validation failed:\n${validation.errors.join('\n')}`);
    }

    const environment = validation.config['environment'];
    const profile = getEnvironmentProfile(
      typeof environment === 'string' ? environment : undefined,
    );

    this.config = Object.freeze({
      ...validation.config,
      ...profile,
      constants: CONSTANTS,
    });

    logger.info('Configuration loaded and validated', {
      environment: this.config['environment'],
      logLevel: this.config['logLevel'],
    });
  }

  loadEnvironmentConfig() {
    const envPath = resolve(process.cwd(), '.env');
    /** @type {Record<string, string>} */
    let envVars = {};

    if (existsSync(envPath)) {
      const envContent = readFileSync(envPath, 'utf-8');
      envVars = Object.fromEntries(
        envContent
          .split('\n')
          .filter((line) => line.includes('='))
          .map((line) => {
            const separatorIndex = line.indexOf('=');
            return [line.slice(0, separatorIndex).trim(), line.slice(separatorIndex + 1).trim()];
          }),
      );
    }

    /**
     * @param {string} key
     * @returns {string|undefined}
     */
    const getEnvValue = (key) => {
      const rawValue = process.env[key] ?? envVars[key];
      return rawValue !== undefined && String(rawValue).trim() !== ''
        ? String(rawValue).trim()
        : undefined;
    };

    return {
      prefix: getEnvValue('SONIC_PREFIX'),
      ownerNumber: getEnvValue('OWNER_NUMBER'),
      environment: getEnvValue('NODE_ENV') || 'production',
    };
  }

  /** @param {string} key */
  get(key) {
    if (!this.config) {
      throw new Error('Configuration not initialized');
    }
    return this.config[key];
  }

  getAll() {
    if (!this.config) {
      throw new Error('Configuration not initialized');
    }
    return this.config;
  }

  /** @param {string} feature */
  isFeatureEnabled(feature) {
    return this.get(feature) === true;
  }

  /** @param {string} key */
  constant(key) {
    const constants = this.get('constants');
    if (typeof constants === 'object' && constants !== null && key in constants) {
      return /** @type {Record<string, unknown>} */ (constants)[key];
    }
    return undefined;
  }
}

container.singleton('configManager', () => new ConfigManager());

export const config = () => container.resolve('configManager').getAll();
/** @param {string} key */
export const get = (key) => container.resolve('configManager').get(key);
/** @param {string} key */
export const constant = (key) => container.resolve('configManager').constant(key);
