import { container } from '../../core/container.js';
import { DatabaseError, QueryError } from '../../core/errors.js';
import { getErrorMessage } from '../../utils/error-message.js';

/**
 * @typedef {{timer: (name: string) => import('../../../types/index.js').Timer,
 *   debug: (message: unknown, ...args: unknown[]) => void,
 *   info: (message: unknown, ...args: unknown[]) => void,
 *   warn: (message: unknown, ...args: unknown[]) => void}} RepositoryLogger
 * @typedef {import('../../../types/sqlite-database.js').SqliteValue} SqliteValue
 */

/** @param {unknown} value @returns {value is SqliteValue} */
const isSqliteValue = (value) =>
  value === null ||
  typeof value === 'string' ||
  typeof value === 'number' ||
  typeof value === 'bigint' ||
  value instanceof Uint8Array;

/** @param {unknown} value @returns {SqliteValue} */
const requireSqliteValue = (value) => {
  if (!isSqliteValue(value)) throw new TypeError('Unsupported SQLite query parameter');
  return value;
};

export class BaseRepository {
  /** @param {string} tableName */
  constructor(tableName) {
    /** @type {string} */
    this.tableName = tableName;
    /** @type {import('../connection-pool.js').ConnectionPool|null} */
    this.connectionPool = null;
    /** @type {RepositoryLogger|null} */
    this.logger = null;
    /** @type {import('../../cache/cache-manager.js').CacheManager|null} */
    this.cache = null;
  }

  async initialize() {
    this.connectionPool = container.resolve('connectionPool');
    this.logger = container.resolve('logger');
    this.cache = container.resolve('cache');
  }

  getLogger() {
    if (!this.logger) throw new Error('Repository logger is not initialized');
    return this.logger;
  }

  getConnectionPool() {
    if (!this.connectionPool) throw new Error('Repository connection pool is not initialized');
    return this.connectionPool;
  }

  getCache() {
    if (!this.cache) throw new Error('Repository cache is not initialized');
    return this.cache;
  }

  /** @param {string} query @param {SqliteValue[]} [params] @param {string} [operation] @returns {Promise<{changes: number, lastInsertRowid: number|bigint}>} */
  async execute(query, params = [], operation = 'execute') {
    const timer = this.getLogger().timer(`db:${operation}`);

    try {
      const result = await this.getConnectionPool().execute(query, params);
      timer.end(true, { table: this.tableName, query: query.substring(0, 100) });
      return result;
    } catch (error) {
      timer.end(false, { table: this.tableName, error: getErrorMessage(error) });
      throw new QueryError(getErrorMessage(error), query, params);
    }
  }

  /** @param {string} query @param {SqliteValue[]} [params] @param {string} [operation] @returns {Promise<unknown>} */
  async get(query, params = [], operation = 'get') {
    const timer = this.getLogger().timer(`db:${operation}`);

    try {
      const result = await this.getConnectionPool().get(query, params);
      timer.end(true, { table: this.tableName, query: query.substring(0, 100) });
      return result;
    } catch (error) {
      timer.end(false, { table: this.tableName, error: getErrorMessage(error) });
      throw new QueryError(getErrorMessage(error), query, params);
    }
  }

  /** @param {string} query @param {SqliteValue[]} [params] @param {string} [operation] @returns {Promise<unknown[]>} */
  async all(query, params = [], operation = 'all') {
    const timer = this.getLogger().timer(`db:${operation}`);

    try {
      const result = await this.getConnectionPool().all(query, params);
      timer.end(true, { table: this.tableName, query: query.substring(0, 100) });
      return result;
    } catch (error) {
      timer.end(false, { table: this.tableName, error: getErrorMessage(error) });
      throw new QueryError(getErrorMessage(error), query, params);
    }
  }

  /** @template T @param {() => Promise<T>} callback @returns {Promise<T>} */
  async transaction(callback) {
    const timer = this.getLogger().timer('db:transaction');

    try {
      const result = await this.getConnectionPool().transaction(callback);
      timer.end(true, { table: this.tableName });
      return result;
    } catch (error) {
      throw new DatabaseError(`Transaction failed: ${getErrorMessage(error)}`);
    }
  }

  /** @param {string|number} id @param {boolean} [useCache] @returns {Promise<unknown>} */
  async findById(id, useCache = true) {
    const cacheKey = `${this.tableName}:${id}`;

    if (useCache) {
      const cached = await this.getCache().get(cacheKey);
      if (cached) {
        this.getLogger().debug(`Cache hit for ${cacheKey}`);
        return cached;
      }
    }

    const query = `SELECT * FROM ${this.tableName} WHERE id = ?`;
    const result = await this.get(query, [id], 'findById');

    if (useCache && result) {
      await this.getCache().set(cacheKey, result, 300);
    }

    return result;
  }

  /** @param {Record<string, unknown>} [conditions] @param {boolean} [useCache] @returns {Promise<unknown>} */
  async findOne(conditions = {}, useCache = true) {
    const { where, params } = this.buildWhereClause(conditions);
    const query = `SELECT * FROM ${this.tableName} ${where} LIMIT 1`;

    const cacheKey = useCache ? `${this.tableName}:one:${JSON.stringify(conditions)}` : null;

    if (useCache && cacheKey) {
      const cached = await this.getCache().get(cacheKey);
      if (cached) {
        this.getLogger().debug(`Cache hit for ${cacheKey}`);
        return cached;
      }
    }

    const result = await this.get(query, params, 'findOne');

    if (useCache && cacheKey && result) {
      await this.getCache().set(cacheKey, result, 300);
    }

    return result;
  }

  /** @param {Record<string, unknown>} [conditions] @param {{orderBy?: string, limit?: number, offset?: number}} [options] @returns {Promise<unknown[]>} */
  async findMany(conditions = {}, options = {}) {
    const { where, params } = this.buildWhereClause(conditions);
    const { orderBy, limit, offset } = options;

    let query = `SELECT * FROM ${this.tableName} ${where}`;

    if (orderBy) {
      query += ` ORDER BY ${orderBy}`;
    }

    if (limit) {
      query += ` LIMIT ${limit}`;
    }

    if (offset) {
      query += ` OFFSET ${offset}`;
    }

    return await this.all(query, params, 'findMany');
  }

  /** @param {Record<string, unknown>} data @returns {Promise<{changes: number, lastInsertRowid: number|bigint}>} */
  async create(data) {
    const fields = Object.keys(data);
    const placeholders = fields.map(() => '?').join(', ');
    const values = Object.values(data).map(requireSqliteValue);

    const query = `INSERT INTO ${this.tableName} (${fields.join(', ')}) VALUES (${placeholders})`;
    const result = await this.execute(query, values, 'create');

    await this.clearCache();

    return result;
  }

  /** @param {string|number} id @param {Record<string, unknown>} data @returns {Promise<{changes: number, lastInsertRowid: number|bigint}>} */
  async update(id, data) {
    const fields = Object.keys(data);
    const setClause = fields.map((field) => `${field} = ?`).join(', ');
    const values = [...Object.values(data).map(requireSqliteValue), id];

    const query = `UPDATE ${this.tableName} SET ${setClause} WHERE id = ?`;
    const result = await this.execute(query, values, 'update');

    await this.getCache().delete(`${this.tableName}:${id}`);
    await this.clearCache();

    return result;
  }

  /** @param {string|number} id @returns {Promise<unknown>} */
  async delete(id) {
    const query = `DELETE FROM ${this.tableName} WHERE id = ?`;
    const result = await this.execute(query, [id], 'delete');

    await this.getCache().delete(`${this.tableName}:${id}`);
    await this.clearCache();

    return result;
  }

  /** @param {Record<string, unknown>} conditions @param {Record<string, unknown>} data @returns {Promise<{changes: number, lastInsertRowid: number|bigint}>} */
  async updateMany(conditions, data) {
    const { where, params: whereParams } = this.buildWhereClause(conditions);
    const fields = Object.keys(data);
    const setClause = fields.map((field) => `${field} = ?`).join(', ');
    const values = [...Object.values(data).map(requireSqliteValue), ...whereParams];

    const query = `UPDATE ${this.tableName} SET ${setClause} ${where}`;
    const result = await this.execute(query, values, 'updateMany');

    await this.clearCache();

    return result;
  }

  /** @param {Record<string, unknown>} conditions @returns {Promise<{changes: number, lastInsertRowid: number|bigint}>} */
  async deleteMany(conditions) {
    const { where, params } = this.buildWhereClause(conditions);
    const query = `DELETE FROM ${this.tableName} ${where}`;
    const result = await this.execute(query, params, 'deleteMany');

    await this.clearCache();

    return result;
  }

  /** @param {Record<string, unknown>} [conditions] @returns {Promise<number>} */
  async count(conditions = {}) {
    const { where, params } = this.buildWhereClause(conditions);
    const query = `SELECT COUNT(*) as count FROM ${this.tableName} ${where}`;

    const result = /** @type {{count:number}|undefined} */ (await this.get(query, params, 'count'));
    return result ? result.count : 0;
  }

  /** @param {Record<string, unknown>} conditions @returns {Promise<boolean>} */
  async exists(conditions) {
    const count = await this.count(conditions);
    return count > 0;
  }

  /** @param {Record<string, unknown>} [conditions] @returns {{where:string,params:SqliteValue[]}} */
  buildWhereClause(conditions = {}) {
    const keys = Object.keys(conditions);

    if (keys.length === 0) {
      return { where: '', params: [] };
    }

    const whereClause = keys
      .map((key) => {
        const value = conditions[key];

        if (Array.isArray(value)) {
          return `${key} IN (${value.map(() => '?').join(', ')})`;
        } else if (value !== null && typeof value === 'object') {
          // Handle operators like { '>=': 100, '<': 200 }
          return Object.entries(value)
            .map(([operator]) => {
              switch (operator) {
                case '>':
                  return `${key} > ?`;
                case '>=':
                  return `${key} >= ?`;
                case '<':
                  return `${key} < ?`;
                case '<=':
                  return `${key} <= ?`;
                case '!=':
                  return `${key} != ?`;
                case 'LIKE':
                  return `${key} LIKE ?`;
                default:
                  return `${key} = ?`;
              }
            })
            .join(' AND ');
        } else {
          return `${key} = ?`;
        }
      })
      .join(' AND ');

    /** @type {SqliteValue[]} */
    const params = [];
    keys.forEach((key) => {
      const value = conditions[key];
      if (Array.isArray(value)) {
        params.push(...value.map(requireSqliteValue));
      } else if (value !== null && typeof value === 'object') {
        params.push(...Object.values(value).map(requireSqliteValue));
      } else {
        params.push(requireSqliteValue(value));
      }
    });

    return {
      where: whereClause ? `WHERE ${whereClause}` : '',
      params,
    };
  }

  /** @returns {Promise<void>} */
  async clearCache() {
    if (!this.cache) return;

    try {
      const cacheKeys = await this.getCache().keys(`${this.tableName}:*`);

      if (cacheKeys.length === 0) {
        this.getLogger().debug(`No cache entries found for table: ${this.tableName}`);
        return;
      }

      for (const key of cacheKeys) {
        await this.getCache().delete(key);
      }

      this.getLogger().info(
        `Cleared ${cacheKeys.length} cache entries for table: ${this.tableName}`,
        {
          clearedKeys: cacheKeys.length,
          tableName: this.tableName,
        },
      );
    } catch (error) {
      this.getLogger().warn('Failed to clear cache', {
        table: this.tableName,
        error: getErrorMessage(error),
      });
      throw error;
    }
  }

  async getStats() {
    const query = `SELECT 
      COUNT(*) as total_records,
      MAX(CASE WHEN created_at IS NOT NULL THEN created_at ELSE 0 END) as latest_record
      FROM ${this.tableName}`;

    return await this.get(query, [], 'getStats');
  }
}
