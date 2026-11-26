import { BaseRepository } from './base-repository.js';
import { container } from '../../core/container.js';
import { InsufficientFundsError, InvalidTransactionError } from '../../core/errors.js';

/**
 * @typedef {typeof import('../../utils/utils.js').jid} JidUtils
 * @typedef {import('../../../types/index.js').User} UserRecord
 */

export class UserRepository extends BaseRepository {
  constructor() {
    super('users');
    /** @type {JidUtils|null} */
    this.jidUtils = null;
  }

  /** @override */
  async initialize() {
    await super.initialize();
    this.jidUtils = /** @type {{jid: JidUtils}} */ (container.resolve('utils')).jid;
  }

  getJidUtils() {
    if (!this.jidUtils) throw new Error('User repository utilities are not initialized');
    return this.jidUtils;
  }

  /** @param {unknown} userId @returns {string} */
  normalizeUserId(userId) {
    const digits = this.getJidUtils().fromUser(userId);
    return digits ? this.getJidUtils().toUser(digits) : '';
  }

  /** @param {unknown} userId @returns {Promise<UserRecord>} */
  async getOrCreate(userId) {
    const id = this.normalizeUserId(userId);
    if (!id) {
      throw new InvalidTransactionError('Invalid user ID');
    }

    let user = await this.findById(id, false);

    if (!user) {
      await this.create({ id });
      user = await this.findById(id, false);
    }

    const profile = this.mapUser(user);
    if (!profile) throw new InvalidTransactionError('User record was not found after creation', id);
    return profile;
  }

  /** @param {unknown} userId @param {number} amount @returns {Promise<number>} */
  async addCoins(userId, amount) {
    const id = this.normalizeUserId(userId);
    if (!id || !Number.isSafeInteger(amount) || amount < 0) {
      throw new InvalidTransactionError('Invalid coin amount or user ID');
    }
    if (amount === 0) {
      return await this.getBalance(id);
    }

    await this.getOrCreate(id);

    const updateQuery = `
      UPDATE users 
      SET balance = balance + ?, 
          total_earned = total_earned + MAX(0, ?)
      WHERE id = ?
    `;

    await this.execute(updateQuery, [amount, amount, id], 'addCoins');
    await this.clearCache();

    await this.logTransaction(null, id, Math.abs(amount), amount > 0 ? 'earn' : 'lose');

    return await this.getBalance(id);
  }

  /** @param {unknown} userId @param {number} amount @returns {Promise<number>} */
  async removeCoins(userId, amount) {
    const id = this.normalizeUserId(userId);
    if (!id || !Number.isSafeInteger(amount) || amount < 0) {
      throw new InvalidTransactionError('Invalid coin amount or user ID');
    }
    await this.getOrCreate(id);

    const updateQuery = `
      UPDATE users 
      SET balance = balance - ?
      WHERE id = ? AND balance >= ?
    `;

    const result = await this.execute(updateQuery, [amount, id, amount], 'removeCoins');
    if (result.changes === 0) {
      const balance = await this.getBalance(id);
      throw new InsufficientFundsError(id, amount, balance);
    }
    await this.logTransaction(id, null, amount, 'spend');

    return await this.getBalance(id);
  }

  /** @param {unknown} userId @param {number} amount @returns {Promise<number>} */
  async setBalance(userId, amount) {
    const id = this.getJidUtils().fromUser(userId);
    if (!id || !Number.isSafeInteger(amount) || amount < 0) {
      throw new InvalidTransactionError('Invalid balance or user ID');
    }
    await this.getOrCreate(id);

    const updateQuery = `UPDATE users SET balance = ? WHERE id = ?`;
    await this.execute(updateQuery, [amount, id], 'setBalance');

    return amount;
  }

  /** @param {unknown} fromId @param {unknown} toId @param {number} amount @returns {Promise<unknown>} */
  async transferCoins(fromId, toId, amount) {
    const from = this.normalizeUserId(fromId);
    const to = this.normalizeUserId(toId);
    if (!from || !to || !Number.isSafeInteger(amount) || amount <= 0) {
      throw new InvalidTransactionError('Invalid transfer amount or user ID');
    }

    const fromUser = await this.getOrCreate(from);

    if (fromUser.balance < amount) {
      throw new InsufficientFundsError(from, amount, fromUser.balance);
    }

    return await this.transaction(async () => {
      const debit = await this.execute(
        `UPDATE users SET balance = balance - ? WHERE id = ? AND balance >= ?`,
        [amount, from, amount],
        'transferFrom',
      );
      if (debit.changes === 0) {
        return { success: false, reason: 'insufficient' };
      }

      await this.execute(
        `UPDATE users SET balance = balance + ? WHERE id = ?`,
        [amount, to],
        'transferTo',
      );

      await this.logTransaction(from, to, amount, 'transfer');

      return {
        success: true,
        fromBalance: await this.getBalance(from),
        toBalance: await this.getBalance(to),
      };
    });
  }

  /** @param {unknown} userId @returns {Promise<number>} */
  async getBalance(userId) {
    const id = this.normalizeUserId(userId);
    const result = await this.get('SELECT balance FROM users WHERE id = ?', [id], 'getBalance');
    if (result === undefined) return 0;
    if (typeof result !== 'object' || result === null || !('balance' in result)) {
      throw new TypeError('Invalid user balance database row');
    }
    if (typeof result.balance !== 'number')
      throw new TypeError('Invalid user balance database row');
    return result.balance;
  }

  /** @param {unknown} userId @param {number} amount @returns {Promise<unknown>} */
  async deposit(userId, amount) {
    const id = this.normalizeUserId(userId);
    if (!id || !Number.isSafeInteger(amount) || amount < 0) {
      throw new InvalidTransactionError('Invalid deposit amount or user ID');
    }
    await this.getOrCreate(id);

    const updateQuery = `
      UPDATE users 
      SET balance = balance - ?, 
          bank = bank + ?
      WHERE id = ? AND balance >= ?
    `;

    const result = await this.execute(updateQuery, [amount, amount, id, amount], 'deposit');
    if (result.changes === 0) {
      const balance = await this.getBalance(id);
      throw new InsufficientFundsError(id, amount, balance);
    }
    await this.logTransaction(id, null, amount, 'deposit');
    await this.getCache().delete(`users:${id}`);
    await this.clearCache();

    const updated = this.mapUser(
      await this.get('SELECT * FROM users WHERE id = ?', [id], 'getUpdatedUser'),
    );
    if (!updated) throw new TypeError('Updated user record was not found');
    return {
      success: true,
      balance: updated.balance,
      bank: updated.bank,
    };
  }

  /** @param {unknown} userId @param {number} amount @returns {Promise<unknown>} */
  async withdraw(userId, amount) {
    const id = this.normalizeUserId(userId);
    if (!id || !Number.isSafeInteger(amount) || amount < 0) {
      throw new InvalidTransactionError('Invalid withdrawal amount or user ID');
    }
    await this.getOrCreate(id);

    const updateQuery = `
      UPDATE users 
      SET balance = balance + ?, 
          bank = bank - ?
      WHERE id = ? AND bank >= ?
    `;

    const result = await this.execute(updateQuery, [amount, amount, id, amount], 'withdraw');
    if (result.changes === 0) {
      const user = await this.getOrCreate(id);
      throw new InsufficientFundsError(id, amount, user.bank);
    }
    await this.logTransaction(null, id, amount, 'withdraw');
    await this.getCache().delete(`users:${id}`);
    await this.clearCache();

    const updated = this.mapUser(
      await this.get('SELECT * FROM users WHERE id = ?', [id], 'getUpdatedUser'),
    );
    if (!updated) throw new TypeError('Updated user record was not found');
    return {
      success: true,
      balance: updated.balance,
      bank: updated.bank,
    };
  }

  /** @param {number} [limit] @param {string} [sortBy] @returns {Promise<unknown[]>} */
  async getLeaderboard(limit = 10, sortBy = 'total') {
    let orderBy;
    switch (sortBy) {
      case 'balance':
        orderBy = 'balance DESC';
        break;
      case 'bank':
        orderBy = 'bank DESC';
        break;
      case 'total':
      default:
        orderBy = '(balance + bank) DESC';
        break;
    }

    const query = `
      SELECT id, balance, bank, total_earned, created_at
      FROM users 
      ORDER BY ${orderBy}
      LIMIT ?
    `;

    const results = await this.all(query, [limit], 'getLeaderboard');
    return results.map((/** @type {unknown} */ user) => this.mapUser(user));
  }

  /** @returns {Promise<unknown>} */
  async getEconomyStats() {
    const query = `
      SELECT 
        COUNT(*) as total_users,
        SUM(balance) as total_cash,
        SUM(bank) as total_bank,
        SUM(balance + bank) as total_wealth,
        AVG(balance + bank) as avg_wealth,
        MAX(balance + bank) as max_wealth,
        SUM(total_earned) as total_earned
      FROM users
    `;

    return await this.get(query, [], 'getEconomyStats');
  }

  /** @param {unknown} userId @returns {Promise<unknown>} */
  async getUserStats(userId) {
    const id = this.getJidUtils().fromUser(userId);
    const user = await this.getOrCreate(id);

    const transactionCount = await this.get(
      'SELECT COUNT(*) as count FROM transactions WHERE from_id = ? OR to_id = ?',
      [id, id],
      'getUserTransactionCount',
    );

    const count =
      typeof transactionCount === 'object' &&
      transactionCount !== null &&
      'count' in transactionCount &&
      typeof transactionCount.count === 'number'
        ? transactionCount.count
        : 0;
    return {
      ...user,
      transactionCount: count,
      totalWealth: user.balance + user.bank,
    };
  }

  /** @param {string|null} fromId @param {string|null} toId @param {number} amount @param {string} type @returns {Promise<void>} */
  async logTransaction(fromId, toId, amount, type) {
    const query = `
      INSERT INTO transactions (from_id, to_id, amount, type)
      VALUES (?, ?, ?, ?)
    `;

    await this.execute(query, [fromId, toId, amount, type], 'logTransaction');
  }

  /** @param {unknown} userId @param {number} [limit] @param {number} [offset] @returns {Promise<unknown[]>} */
  async getTransactions(userId, limit = 10, offset = 0) {
    const id = this.getJidUtils().fromUser(userId);
    const query = `
      SELECT * FROM transactions 
      WHERE from_id = ? OR to_id = ?
      ORDER BY timestamp DESC
      LIMIT ? OFFSET ?
    `;

    return await this.all(query, [id, id, limit, offset], 'getTransactions');
  }

  /** @param {unknown} query @param {number} [limit] @returns {Promise<unknown[]>} */
  async searchUsers(query, limit = 10) {
    const searchQuery = `
      SELECT id, balance, bank, total_earned, created_at
      FROM users 
      WHERE id LIKE ?
      ORDER BY (balance + bank) DESC
      LIMIT ?
    `;

    const results = await this.all(searchQuery, [`%${query}%`, limit], 'searchUsers');
    return results.map((/** @type {unknown} */ user) => this.mapUser(user));
  }

  /** @param {unknown} dbUser @returns {UserRecord|null} */
  mapUser(dbUser) {
    if (typeof dbUser !== 'object' || dbUser === null) return null;
    const row = /** @type {Record<string, unknown>} */ (dbUser);
    const balance = row['balance'] === null || row['balance'] === undefined ? 0 : row['balance'];
    const bank = row['bank'] === null || row['bank'] === undefined ? 0 : row['bank'];
    const totalEarned =
      row['total_earned'] === null || row['total_earned'] === undefined ? 0 : row['total_earned'];
    const createdAt =
      typeof row['created_at'] === 'number'
        ? row['created_at']
        : typeof row['created_at'] === 'string'
          ? Date.parse(row['created_at'])
          : Number.NaN;
    if (
      typeof row['id'] !== 'string' ||
      typeof balance !== 'number' ||
      typeof bank !== 'number' ||
      typeof totalEarned !== 'number' ||
      !Number.isFinite(createdAt)
    ) {
      throw new TypeError('Invalid user database row');
    }

    return {
      id: row['id'],
      balance,
      bank,
      totalEarned,
      createdAt,
      totalWealth: balance + bank,
    };
  }

  /** @param {Array<{userId:unknown}>} updates @returns {Promise<unknown[]>} */
  async batchUpdateUsers(updates) {
    return await this.transaction(async () => {
      const results = [];

      for (const update of updates) {
        const { userId, ...data } = update;
        const id = this.getJidUtils().fromUser(userId);

        const fields = Object.keys(data);
        const setClause = fields.map((field) => `${field} = ?`).join(', ');
        const values = [...Object.values(data), id];

        const query = `UPDATE users SET ${setClause} WHERE id = ?`;
        await this.execute(query, values, 'batchUpdate');

        results.push({ id, success: true });
      }

      return results;
    });
  }

  /** @param {number} [days] @returns {Promise<unknown[]>} */
  async getInactiveUsers(days = 30) {
    const query = `
      SELECT u.* FROM users u
      LEFT JOIN transactions t ON u.id = t.from_id OR u.id = t.to_id
      WHERE t.timestamp < ? OR t.timestamp IS NULL
      GROUP BY u.id
      HAVING MAX(t.timestamp) < ? OR MAX(t.timestamp) IS NULL
    `;

    const cutoffTime = Date.now() - days * 24 * 60 * 60 * 1000;
    const results = await this.all(query, [cutoffTime, cutoffTime], 'getInactiveUsers');
    return results.map((/** @type {unknown} */ user) => this.mapUser(user));
  }
}
