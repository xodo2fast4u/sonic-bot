import { BaseRepository } from './base-repository.js';
import { container } from '../../core/container.js';

/**
 * @typedef {typeof import('../../utils/utils.js').jid} JidUtils
 * @typedef {{user_id?: string, item_name: string, quantity: number, created_at?: number}} InventoryRow
 * @typedef {{userId?: string, itemName: string, quantity: number}} InventoryItem
 */

export class InventoryRepository extends BaseRepository {
  constructor() {
    super('inventory');
    /** @type {JidUtils|null} */
    this.jidUtils = null;
  }

  /** @override */
  async initialize() {
    await super.initialize();
    this.jidUtils = /** @type {{jid: JidUtils}} */ (container.resolve('utils')).jid;
  }

  getJidUtils() {
    if (!this.jidUtils) throw new Error('Inventory repository utilities are not initialized');
    return this.jidUtils;
  }

  /** @param {unknown} userId @returns {Promise<unknown[]>} */
  async getUserInventory(userId) {
    const id = this.getJidUtils().toUser(this.getJidUtils().fromUser(userId));
    const query = `
      SELECT item_name, quantity 
      FROM inventory 
      WHERE user_id = ?
      ORDER BY item_name
    `;

    const results = await this.all(query, [id], 'getUserInventory');
    return results.map((/** @type {unknown} */ item) => this.mapItem(item));
  }

  /** @param {unknown} userId @param {string} itemName @param {number} [quantity] @returns {Promise<{changes: number, lastInsertRowid: number|bigint}>} */
  async addItem(userId, itemName, quantity = 1) {
    const id = this.getJidUtils().toUser(this.getJidUtils().fromUser(userId));

    await this.getOrCreateUser(id);

    const query = `
      INSERT INTO inventory (user_id, item_name, quantity)
      VALUES (?, ?, ?)
      ON CONFLICT(user_id, item_name) 
      DO UPDATE SET quantity = quantity + excluded.quantity
    `;

    const result = await this.execute(query, [id, itemName, quantity], 'addItem');

    await this.clearUserCache(id);

    return result;
  }

  /** @param {unknown} userId @param {string} itemName @param {number} [quantity] @returns {Promise<void>} */
  async removeItem(userId, itemName, quantity = 1) {
    const id = this.getJidUtils().toUser(this.getJidUtils().fromUser(userId));

    const updateQuery = `
      UPDATE inventory 
      SET quantity = quantity - ?
      WHERE user_id = ? AND item_name = ?
    `;

    await this.execute(updateQuery, [quantity, id, itemName], 'removeItem');
    await this.execute('DELETE FROM inventory WHERE quantity <= 0', [], 'deleteEmptyItems');

    await this.clearUserCache(id);
  }

  /** @param {unknown} userId @param {string} itemName @param {number} [quantity] @returns {Promise<boolean>} */
  async hasItem(userId, itemName, quantity = 1) {
    const id = this.getJidUtils().toUser(this.getJidUtils().fromUser(userId));
    const query = `
      SELECT quantity FROM inventory 
      WHERE user_id = ? AND item_name = ?
    `;

    const result = await this.get(query, [id, itemName], 'hasItem');
    const itemQuantity = this.readQuantity(result);
    return itemQuantity !== undefined && itemQuantity >= quantity;
  }

  /** @param {unknown} userId @param {string} itemName @returns {Promise<number>} */
  async getItemQuantity(userId, itemName) {
    const id = this.getJidUtils().toUser(this.getJidUtils().fromUser(userId));
    const query = `
      SELECT quantity FROM inventory 
      WHERE user_id = ? AND item_name = ?
    `;

    return this.readQuantity(await this.get(query, [id, itemName], 'getItemQuantity')) ?? 0;
  }

  /** @param {unknown} userId @param {string} itemName @param {number} quantity @returns {Promise<void>} */
  async setItemQuantity(userId, itemName, quantity) {
    const id = this.getJidUtils().fromUser(userId);

    if (quantity <= 0) {
      await this.execute(
        'DELETE FROM inventory WHERE user_id = ? AND item_name = ?',
        [id, itemName],
        'deleteItem',
      );
    } else {
      const query = `
        INSERT INTO inventory (user_id, item_name, quantity)
        VALUES (?, ?, ?)
        ON CONFLICT(user_id, item_name) 
        DO UPDATE SET quantity = excluded.quantity
      `;

      await this.execute(query, [id, itemName, quantity], 'setItemQuantity');
    }

    await this.clearUserCache(id);
  }

  /** @param {unknown} fromId @param {unknown} toId @param {string} itemName @param {number} quantity */
  async transferItem(fromId, toId, itemName, quantity) {
    const from = this.getJidUtils().toUser(this.getJidUtils().fromUser(fromId));
    const to = this.getJidUtils().toUser(this.getJidUtils().fromUser(toId));

    const fromQuantity = await this.getItemQuantity(from, itemName);

    if (fromQuantity < quantity) {
      throw new Error(`Insufficient items: ${fromQuantity} < ${quantity}`);
    }

    return await this.transaction(async () => {
      await this.removeItem(from, itemName, quantity);

      await this.addItem(to, itemName, quantity);

      return {
        success: true,
        fromQuantity: await this.getItemQuantity(from, itemName),
        toQuantity: await this.getItemQuantity(to, itemName),
      };
    });
  }

  /** @param {string} itemName @param {number} [limit] @returns {Promise<unknown[]>} */
  async getItemsByName(itemName, limit = 50) {
    const query = `
      SELECT user_id, item_name, quantity
      FROM inventory
      WHERE item_name = ?
      ORDER BY quantity DESC
      LIMIT ?
    `;

    return await this.all(query, [itemName, limit], 'getItemsByName');
  }

  /** @param {number} [maxQuantity] @param {number} [limit] @returns {Promise<unknown[]>} */
  async getRareItems(maxQuantity = 5, limit = 20) {
    const query = `
      SELECT user_id, item_name, quantity
      FROM inventory
      WHERE quantity <= ?
      ORDER BY quantity ASC, item_name
      LIMIT ?
    `;

    return await this.all(query, [maxQuantity, limit], 'getRareItems');
  }

  /** @param {number} [minQuantity] @param {number} [limit] @returns {Promise<unknown[]>} */
  async getCommonItems(minQuantity = 100, limit = 20) {
    const query = `
      SELECT user_id, item_name, quantity
      FROM inventory
      WHERE quantity >= ?
      ORDER BY quantity DESC, item_name
      LIMIT ?
    `;

    return await this.all(query, [minQuantity, limit], 'getCommonItems');
  }

  /** @returns {Promise<unknown>} */
  async getInventoryStats() {
    const query = `
      SELECT 
        COUNT(DISTINCT user_id) as unique_users,
        COUNT(DISTINCT item_name) as unique_items,
        SUM(quantity) as total_items,
        AVG(quantity) as avg_quantity,
        MAX(quantity) as max_quantity,
        COUNT(*) as total_inventory_entries
      FROM inventory
    `;

    return await this.get(query, [], 'getInventoryStats');
  }

  /** @param {unknown} userId @returns {Promise<unknown>} */
  async getUserInventoryCount(userId) {
    const id = this.getJidUtils().fromUser(userId);
    const query = `
      SELECT 
        COUNT(*) as item_count,
        SUM(quantity) as total_quantity
      FROM inventory
      WHERE user_id = ?
    `;

    return await this.get(query, [id], 'getUserInventoryCount');
  }

  /** @param {string} searchTerm @param {number} [limit] @returns {Promise<InventoryItem[]>} */
  async searchItems(searchTerm, limit = 20) {
    const query = `
      SELECT user_id, item_name, quantity
      FROM inventory
      WHERE item_name LIKE ?
      ORDER BY quantity DESC
      LIMIT ?
    `;

    const results = await this.all(query, [`%${searchTerm}%`, limit], 'searchItems');
    return results.map((/** @type {unknown} */ item) => this.mapItem(item));
  }

  /** @param {string} itemName @param {number} [limit] @returns {Promise<InventoryItem[]>} */
  async getTopItemHolders(itemName, limit = 10) {
    const query = `
      SELECT user_id, item_name, quantity
      FROM inventory
      WHERE item_name = ?
      ORDER BY quantity DESC
      LIMIT ?
    `;

    const results = await this.all(query, [itemName, limit], 'getTopItemHolders');
    return results.map((/** @type {unknown} */ item) => this.mapItem(item));
  }

  /** @param {unknown} userId @param {number} [limit] @returns {Promise<unknown[]>} */
  async getUserTopItems(userId, limit = 10) {
    const id = this.getJidUtils().fromUser(userId);
    const query = `
      SELECT item_name, quantity
      FROM inventory
      WHERE user_id = ?
      ORDER BY quantity DESC
      LIMIT ?
    `;

    const results = await this.all(query, [id, limit], 'getUserTopItems');
    return results.map((/** @type {unknown} */ item) => this.mapItem(item));
  }

  /** @param {Array<{userId:unknown,itemName:string,quantity:number}>} additions */
  async batchAddItems(additions) {
    return await this.transaction(async () => {
      const results = [];

      for (const addition of additions) {
        const { userId, itemName, quantity } = addition;
        const id = this.getJidUtils().fromUser(userId);

        await this.getOrCreateUser(id);

        const query = `
          INSERT INTO inventory (user_id, item_name, quantity)
          VALUES (?, ?, ?)
          ON CONFLICT(user_id, item_name) 
          DO UPDATE SET quantity = quantity + excluded.quantity
        `;

        await this.execute(query, [id, itemName, quantity], 'batchAddItems');

        results.push({ userId, itemName, quantity, success: true });
      }

      return results;
    });
  }

  /** @param {unknown} userId @returns {Promise<void>} */
  async clearUserInventory(userId) {
    const id = this.getJidUtils().fromUser(userId);
    await this.execute('DELETE FROM inventory WHERE user_id = ?', [id], 'clearUserInventory');

    await this.clearUserCache(id);
  }

  /** @param {number} [hours] @param {number} [limit] @returns {Promise<unknown[]>} */
  async getExpiringItems(hours = 24, limit = 20) {
    const query = `
      SELECT user_id, item_name, quantity, created_at
      FROM inventory
      WHERE created_at < ?
      ORDER BY created_at ASC
      LIMIT ?
    `;

    const expirationTime = Date.now() - hours * 60 * 60 * 1000;
    const results = await this.all(query, [expirationTime, limit], 'getExpiringItems');

    return results.map((item) => {
      if (typeof item !== 'object' || item === null) {
        throw new TypeError('Invalid expiring inventory database row');
      }
      const row = /** @type {Record<string, unknown>} */ (item);
      if (
        typeof row['user_id'] !== 'string' ||
        typeof row['item_name'] !== 'string' ||
        typeof row['quantity'] !== 'number' ||
        typeof row['created_at'] !== 'number'
      ) {
        throw new TypeError('Invalid expiring inventory database row');
      }
      return {
        userId: this.getJidUtils().toUser(row['user_id']),
        itemName: row['item_name'],
        quantity: row['quantity'],
        createdAt: row['created_at'],
        ageHours: Math.floor((Date.now() - row['created_at']) / (60 * 60 * 1000)),
      };
    });
  }

  /** @param {unknown} userId @returns {Promise<string>} */
  async getOrCreateUser(userId) {
    const id = this.getJidUtils().toUser(this.getJidUtils().fromUser(userId));
    if (!id) throw new Error('Invalid user ID');

    await this.execute('INSERT OR IGNORE INTO users (id) VALUES (?)', [id], 'getOrCreateUser');

    return id;
  }

  /** @param {unknown} userId @returns {Promise<void>} */
  async clearUserCache(userId) {
    const cacheKeys = [
      `inventory:${userId}`,
      `inventory:count:${userId}`,
      `inventory:top:${userId}`,
    ];

    for (const key of cacheKeys) {
      await this.getCache().delete(key);
    }
  }

  /** @param {unknown} value @returns {number|undefined} */
  readQuantity(value) {
    if (value === undefined) return undefined;
    if (typeof value !== 'object' || value === null || !('quantity' in value)) {
      throw new TypeError('Invalid inventory quantity row');
    }
    if (typeof value.quantity !== 'number') throw new TypeError('Invalid inventory quantity row');
    return value.quantity;
  }

  /** @param {unknown} dbItem @returns {InventoryItem} */
  mapItem(dbItem) {
    if (typeof dbItem !== 'object' || dbItem === null) {
      throw new TypeError('Invalid inventory database row');
    }
    const row = /** @type {Record<string, unknown>} */ (dbItem);
    if (
      typeof row['item_name'] !== 'string' ||
      typeof row['quantity'] !== 'number' ||
      (row['user_id'] !== undefined && typeof row['user_id'] !== 'string')
    ) {
      throw new TypeError('Invalid inventory database row');
    }

    return {
      userId: row['user_id'],
      itemName: row['item_name'],
      quantity: row['quantity'],
    };
  }

  /** @param {string} itemName @returns {Promise<unknown>} */
  async getItemDistribution(itemName) {
    const query = `
      SELECT 
        COUNT(*) as holder_count,
        SUM(quantity) as total_quantity,
        AVG(quantity) as avg_quantity,
        MAX(quantity) as max_quantity,
        MIN(quantity) as min_quantity
      FROM inventory
      WHERE item_name = ?
    `;

    return await this.get(query, [itemName], 'getItemDistribution');
  }

  /** @param {unknown} userId @returns {Promise<unknown>} */
  async getUserInventorySummary(userId) {
    const id = this.getJidUtils().fromUser(userId);
    const query = `
      SELECT 
        COUNT(*) as unique_items,
        SUM(quantity) as total_items
      FROM inventory
      WHERE user_id = ?
    `;

    return await this.get(query, [id], 'getUserInventorySummary');
  }
}
