import { EventEmitter } from 'events';
import { container } from '../core/container.js';
import { DatabaseError, ConnectionError } from '../core/errors.js';
import { openDatabase } from './open-database.js';
import { getErrorMessage } from '../utils/error-message.js';

/**
 * @typedef {import('../../types/sqlite-database.js').SqliteDatabase} SqliteDatabase
 * @typedef {import('../../types/sqlite-database.js').SqliteValue} SqliteValue
 * @typedef {{info: (message: unknown, ...args: unknown[]) => void, debug: (message: unknown, ...args: unknown[]) => void}} PoolLogger
 */

/** @param {string} dbPath @param {Record<string, unknown>} [options] */
class Connection {
  /** @param {string} dbPath @param {Record<string, unknown>} [options] */
  constructor(dbPath, options = {}) {
    /** @type {SqliteDatabase|null} */
    this.db = null;
    /** @type {string} */
    this.dbPath = dbPath;
    /** @type {unknown} */
    this.options = options;
    this.inUse = false;
    this.createdAt = Date.now();
    this.lastUsed = Date.now();
    this.queryCount = 0;
  }

  /** @returns {Promise<SqliteDatabase>} */
  async connect() {
    if (this.db) return this.db;

    try {
      this.db = openDatabase(this.dbPath);

      this.db.pragma('journal_mode = WAL');
      this.db.pragma('synchronous = NORMAL');
      this.db.pragma('cache_size = 10000');
      this.db.pragma('temp_store = MEMORY');
      this.db.pragma('mmap_size = 268435456');

      return this.db;
    } catch (error) {
      throw new ConnectionError(`Failed to connect to database: ${getErrorMessage(error)}`, {
        dbPath: this.dbPath,
      });
    }
  }

  async disconnect() {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  /** @param {string} query @param {SqliteValue[]} [params] @returns {Promise<{changes: number, lastInsertRowid: number|bigint}>} */
  async execute(query, params = []) {
    const db = this.db || (await this.connect());

    this.inUse = true;
    this.lastUsed = Date.now();
    this.queryCount++;

    try {
      const stmt = db.prepare(query);
      const result = stmt.run(...params);
      return result;
    } catch (error) {
      throw new DatabaseError(`Query execution failed: ${getErrorMessage(error)}`, query, {
        params,
      });
    } finally {
      this.inUse = false;
    }
  }

  /** @template T @param {string} query @param {SqliteValue[]} [params] @returns {Promise<T|undefined>} */
  async get(query, params = []) {
    const db = this.db || (await this.connect());

    this.inUse = true;
    this.lastUsed = Date.now();
    this.queryCount++;

    try {
      const stmt = db.prepare(query);
      const result = /** @type {T|undefined} */ (stmt.get(...params));
      return result;
    } catch (error) {
      throw new DatabaseError(`Query execution failed: ${getErrorMessage(error)}`, query, {
        params,
      });
    } finally {
      this.inUse = false;
    }
  }

  /** @template T @param {string} query @param {SqliteValue[]} [params] @returns {Promise<T[]>} */
  async all(query, params = []) {
    const db = this.db || (await this.connect());

    this.inUse = true;
    this.lastUsed = Date.now();
    this.queryCount++;

    try {
      const stmt = db.prepare(query);
      const result = /** @type {T[]} */ (stmt.all(...params));
      return result;
    } catch (error) {
      throw new DatabaseError(`Query execution failed: ${getErrorMessage(error)}`, query, {
        params,
      });
    } finally {
      this.inUse = false;
    }
  }

  /** @param {number} maxAge @returns {boolean} */
  isExpired(maxAge) {
    return Date.now() - this.createdAt > maxAge;
  }

  /** @param {number} maxIdleTime @returns {boolean} */
  isIdle(maxIdleTime) {
    return Date.now() - this.lastUsed > maxIdleTime;
  }
}

export class ConnectionPool extends EventEmitter {
  /** @param {{maxConnections?:number,minConnections?:number,maxIdleTime?:number,maxAge?:number,acquireTimeout?:number}} [options] */
  constructor(options = {}) {
    super();
    /** @type {{maxConnections:number,minConnections:number,maxIdleTime:number,maxAge:number,acquireTimeout:number}} */
    this.options = {
      maxConnections: options.maxConnections || 10,
      minConnections: options.minConnections || 2,
      maxIdleTime: options.maxIdleTime || 300000,
      maxAge: options.maxAge || 3600000,
      acquireTimeout: options.acquireTimeout || 10000,
      ...options,
    };

    /** @type {Connection[]} */
    this.connections = [];
    /** @type {Array<{resolve:(connection:Connection)=>void,reject:(error:unknown)=>void}>} */
    this.waitingQueue = [];
    this.totalConnections = 0;
    this.activeConnections = 0;
    /** @type {PoolLogger|null} */
    this.logger = null;
    /** @type {string} */
    this.dbPath = '';
    this.initialized = false;
  }

  /** @param {string} dbPath @returns {Promise<void>} */
  async initialize(dbPath) {
    this.dbPath = dbPath;
    this.logger = container.resolve('logger');

    for (let i = 0; i < this.options.minConnections; i++) {
      await this.createConnection();
    }

    this.startMaintenanceTimer();

    this.initialized = true;
    this.getLogger().info('Connection pool initialized', {
      dbPath,
      minConnections: this.options.minConnections,
      maxConnections: this.options.maxConnections,
    });

    this.emit('initialized');
  }

  /** @returns {Promise<Connection>} */
  async createConnection() {
    if (this.totalConnections >= this.options.maxConnections) {
      throw new DatabaseError('Maximum connections reached');
    }

    const connection = new Connection(this.dbPath, this.options);
    await connection.connect();

    this.connections.push(connection);
    this.totalConnections++;

    this.getLogger().debug('Created new database connection', {
      totalConnections: this.totalConnections,
    });

    return connection;
  }

  /** @returns {Promise<Connection>} */
  async acquire() {
    if (!this.initialized) {
      throw new DatabaseError('Connection pool not initialized');
    }

    const availableConnection = this.connections.find((conn) => !conn.inUse);

    if (availableConnection) {
      this.activeConnections++;
      return availableConnection;
    }

    if (this.totalConnections < this.options.maxConnections) {
      const newConnection = await this.createConnection();
      this.activeConnections++;
      return newConnection;
    }

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        const index = this.waitingQueue.findIndex((item) => item.resolve === resolve);
        if (index !== -1) {
          this.waitingQueue.splice(index, 1);
        }
        reject(new DatabaseError('Connection acquire timeout'));
      }, this.options.acquireTimeout);

      this.waitingQueue.push({
        resolve: (connection) => {
          clearTimeout(timeout);
          this.activeConnections++;
          resolve(connection);
        },
        reject: (error) => {
          clearTimeout(timeout);
          reject(error);
        },
      });
    });
  }

  /** @param {Connection} connection @returns {Promise<void>} */
  async release(connection) {
    this.activeConnections--;

    if (this.waitingQueue.length > 0) {
      const waiter = this.waitingQueue.shift();
      if (waiter) {
        waiter.resolve(connection);
      }
      return;
    }

    if (
      this.totalConnections > this.options.minConnections &&
      connection.isIdle(this.options.maxIdleTime)
    ) {
      await this.removeConnection(connection);
    }
  }

  /** @param {Connection} connection @returns {Promise<void>} */
  async removeConnection(connection) {
    const index = this.connections.indexOf(connection);
    if (index !== -1) {
      this.connections.splice(index, 1);
      this.totalConnections--;
      await connection.disconnect();

      this.getLogger().debug('Removed database connection', {
        totalConnections: this.totalConnections,
      });
    }
  }

  /** @param {string} query @param {SqliteValue[]} [params] @returns {Promise<{changes: number, lastInsertRowid: number|bigint}>} */
  async execute(query, params = []) {
    const connection = await this.acquire();
    try {
      return await connection.execute(query, params);
    } finally {
      await this.release(connection);
    }
  }

  /** @template T @param {string} query @param {SqliteValue[]} [params] @returns {Promise<T|undefined>} */
  async get(query, params = []) {
    const connection = await this.acquire();
    try {
      return await connection.get(query, params);
    } finally {
      await this.release(connection);
    }
  }

  /** @template T @param {string} query @param {SqliteValue[]} [params] @returns {Promise<T[]>} */
  async all(query, params = []) {
    const connection = await this.acquire();
    try {
      return await connection.all(query, params);
    } finally {
      await this.release(connection);
    }
  }

  /** @template T @param {() => Promise<T>} callback @returns {Promise<T>} */
  async transaction(callback) {
    const connection = await this.acquire();
    try {
      return await callback();
    } finally {
      await this.release(connection);
    }
  }

  startMaintenanceTimer() {
    setInterval(() => {
      this.maintenance();
    }, 60000);
  }

  async maintenance() {
    const connectionsToRemove = [];

    for (const connection of this.connections) {
      if (connection.isExpired(this.options.maxAge)) {
        connectionsToRemove.push(connection);
      } else if (
        this.totalConnections > this.options.minConnections &&
        connection.isIdle(this.options.maxIdleTime)
      ) {
        connectionsToRemove.push(connection);
      }
    }

    for (const connection of connectionsToRemove) {
      await this.removeConnection(connection);
    }

    while (this.totalConnections < this.options.minConnections) {
      await this.createConnection();
    }

    if (connectionsToRemove.length > 0) {
      this.getLogger().debug('Maintenance completed', {
        removedConnections: connectionsToRemove.length,
        totalConnections: this.totalConnections,
      });
    }
  }

  getStats() {
    return {
      totalConnections: this.totalConnections,
      activeConnections: this.activeConnections,
      idleConnections: this.totalConnections - this.activeConnections,
      waitingQueue: this.waitingQueue.length,
      maxConnections: this.options.maxConnections,
      minConnections: this.options.minConnections,
    };
  }

  async close() {
    for (const connection of this.connections) {
      await connection.disconnect();
    }

    this.connections = [];
    this.totalConnections = 0;
    this.activeConnections = 0;
    this.initialized = false;

    this.getLogger().info('Connection pool closed');
  }

  getLogger() {
    if (!this.logger) throw new Error('Connection pool logger is not initialized');
    return this.logger;
  }
}

container.singleton('connectionPool', () => new ConnectionPool());
