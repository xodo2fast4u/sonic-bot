import { EventEmitter } from 'node:events';

export class NodeCache extends EventEmitter {
  /** @param {Record<string, unknown>} [options] */
  constructor(options = {}) {
    super();
    this.options = {
      stdTTL:
        typeof options['stdTTL'] === 'number' || typeof options['stdTTL'] === 'string'
          ? options['stdTTL']
          : 0,
      checkperiod: typeof options['checkperiod'] === 'number' ? options['checkperiod'] : 600,
      useClones: options['useClones'] !== false,
      deleteOnExpire: options['deleteOnExpire'] !== false,
      maxKeys: typeof options['maxKeys'] === 'number' ? options['maxKeys'] : -1,
    };
    /** @type {Map<string, {value: unknown, expiresAt: number|null}>} */
    this.store = new Map();
    /** @type {ReturnType<typeof setInterval>|null} */
    this.cleanupTimer = null;

    if (this.options.checkperiod > 0) {
      this.cleanupTimer = setInterval(() => this._deleteExpired(), this.options.checkperiod * 1000);
      this.cleanupTimer.unref?.();
    }
  }

  /** @param {unknown} value @returns {unknown} */
  clone(value) {
    if (!this.options.useClones) return value;
    if (value === undefined) return undefined;
    if (typeof globalThis.structuredClone === 'function') {
      try {
        return globalThis.structuredClone(value);
      } catch {
        // Fall through to the original value for non-cloneable objects.
      }
    }
    return value;
  }

  /** @param {number|string|undefined} ttl @returns {number|null} */
  resolveTtl(ttl) {
    const resolvedTtl = ttl === undefined ? this.options.stdTTL : ttl;
    if (typeof resolvedTtl === 'string') {
      const match = resolvedTtl.trim().match(/^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)?$/i);
      if (!match) return null;
      const amount = Number(match[1]);
      const unit = (match[2] || 'ms').toLowerCase();
      const multipliers = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000 };
      const milliseconds = amount * multipliers[/** @type {keyof typeof multipliers} */ (unit)];
      return milliseconds > 0 ? Date.now() + milliseconds : null;
    }
    if (typeof resolvedTtl === 'number') {
      return resolvedTtl > 0 ? Date.now() + resolvedTtl * 1000 : null;
    }
    return null;
  }

  /** @param {string|number} key @param {unknown} value @param {number|string} [ttl] @returns {boolean} */
  set(key, value, ttl) {
    const normalizedKey = String(key);
    if (
      !this.store.has(normalizedKey) &&
      this.options.maxKeys > 0 &&
      this.store.size >= this.options.maxKeys
    ) {
      throw new Error('Key limit reached');
    }
    const expiresAt = this.resolveTtl(ttl);
    this.store.set(normalizedKey, { value: this.clone(value), expiresAt });
    this.emit('set', normalizedKey, this.clone(value));
    return true;
  }

  /** @param {Array<{key:string|number,value:unknown,ttl?:number|string}>} items @returns {boolean} */
  mset(items) {
    for (const item of items) this.set(item.key, item.value, item.ttl);
    return true;
  }

  /**
   * @template T
   * @param {string|number} key
   * @returns {T|undefined}
   */
  get(key) {
    const normalizedKey = String(key);
    const entry = this.store.get(normalizedKey);
    if (!entry) return undefined;
    if (entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
      this.store.delete(normalizedKey);
      if (this.options.deleteOnExpire) this.emit('expired', normalizedKey, this.clone(entry.value));
      return undefined;
    }
    this.emit('change', normalizedKey, this.clone(entry.value));
    return /** @type {T|undefined} */ (this.clone(entry.value));
  }

  /** @param {Array<string|number>} keys @returns {Record<string, unknown>} */
  mget(keys) {
    /** @type {Record<string, unknown>} */
    const result = {};
    for (const key of keys) {
      const normalizedKey = String(key);
      const value = this.get(normalizedKey);
      if (value !== undefined) result[normalizedKey] = value;
    }
    return result;
  }

  /** @param {string|number} key @returns {unknown|undefined} */
  take(key) {
    const value = this.get(key);
    if (value !== undefined) this.del(key);
    return value;
  }

  /** @param {string|number|Array<string|number>} key @returns {number} */
  del(key) {
    const keys = Array.isArray(key) ? key : [key];
    let deleted = 0;
    for (const item of keys) {
      if (this.store.delete(String(item))) deleted++;
    }
    if (deleted > 0) this.emit('del', Array.isArray(key) ? keys.map(String) : keys.map(String));
    return deleted;
  }

  /** @param {Array<string|number>} keys @returns {number} */
  mdel(keys) {
    return this.del(keys);
  }

  /** @param {string|number} key @param {number|string} [ttl] @returns {boolean} */
  ttl(key, ttl) {
    const normalizedKey = String(key);
    const entry = this.store.get(normalizedKey);
    if (!entry) return false;
    entry.expiresAt = this.resolveTtl(ttl);
    return true;
  }

  /** @param {string|number} key @returns {number|undefined} */
  getTtl(key) {
    const entry = this.store.get(String(key));
    if (!entry) return undefined;
    if (entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
      this.store.delete(String(key));
      return undefined;
    }
    return entry.expiresAt ?? undefined;
  }

  /** @param {string|number} key @returns {boolean} */
  has(key) {
    return this.get(key) !== undefined;
  }

  /** @returns {Array<string>} */
  keys() {
    this._deleteExpired();
    return Array.from(this.store.keys());
  }

  /** @returns {void} */
  flushAll() {
    this.store.clear();
  }

  /** @returns {void} */
  flushStats() {
    // Intentionally present for node-cache compatibility.
  }

  /** @returns {{keys:number,values:number}} */
  getStats() {
    this._deleteExpired();
    return { keys: this.store.size, values: this.store.size };
  }

  /** @returns {void} */
  close() {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  _deleteExpired() {
    const now = Date.now();
    for (const [key, entry] of this.store.entries()) {
      if (entry.expiresAt !== null && entry.expiresAt <= now) {
        this.store.delete(key);
        if (this.options.deleteOnExpire) this.emit('expired', key, this.clone(entry.value));
      }
    }
  }
}

export default NodeCache;
