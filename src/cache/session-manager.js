import { container } from '../core/container.js';
import { UnauthorizedError } from '../core/errors.js';
import { getErrorMessage } from '../utils/error-message.js';

/** @typedef {{info: (message: unknown, ...args: unknown[]) => void, debug: (message: unknown, ...args: unknown[]) => void, warn: (message: unknown, ...args: unknown[]) => void}} SessionLogger */

/**
 * @typedef {{
 *   userId: string,
 *   createdAt: number,
 *   lastAccessed: number,
 *   accessCount: number,
 *   permissions: string[],
 *   metadata: [string, unknown][],
 *   groupMemberships: string[],
 *   adminGroups: string[]
 * }} SerializedUserSession
 */

/** @param {unknown} value @returns {value is SerializedUserSession} */
const isSerializedUserSession = (value) => {
  if (typeof value !== 'object' || value === null) return false;
  const record = /** @type {Record<string, unknown>} */ (value);
  return (
    typeof record['userId'] === 'string' &&
    typeof record['createdAt'] === 'number' &&
    typeof record['lastAccessed'] === 'number' &&
    typeof record['accessCount'] === 'number' &&
    Array.isArray(record['permissions']) &&
    record['permissions'].every((permission) => typeof permission === 'string') &&
    Array.isArray(record['metadata']) &&
    record['metadata'].every(
      (entry) => Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string',
    ) &&
    Array.isArray(record['groupMemberships']) &&
    record['groupMemberships'].every((groupId) => typeof groupId === 'string') &&
    Array.isArray(record['adminGroups']) &&
    record['adminGroups'].every((groupId) => typeof groupId === 'string')
  );
};

class UserSession {
  /** @param {string} userId */
  constructor(userId) {
    this.userId = userId;
    this.createdAt = Date.now();
    this.lastAccessed = Date.now();
    this.accessCount = 0;
    this.permissions = new Set();
    this.metadata = new Map();
    this.groupMemberships = new Set();
    this.adminGroups = new Set();
  }

  access() {
    this.lastAccessed = Date.now();
    this.accessCount++;
  }

  /** @param {string} permission */
  addPermission(permission) {
    this.permissions.add(permission);
  }

  /** @param {string} permission */
  hasPermission(permission) {
    return this.permissions.has(permission) || this.permissions.has('*');
  }

  /** @param {string} permission */
  removePermission(permission) {
    this.permissions.delete(permission);
  }

  /** @param {string} groupId @param {boolean} [isAdmin] */
  addGroup(groupId, isAdmin = false) {
    this.groupMemberships.add(groupId);
    if (isAdmin) {
      this.adminGroups.add(groupId);
    }
  }

  /** @param {string} groupId */
  removeGroup(groupId) {
    this.groupMemberships.delete(groupId);
    this.adminGroups.delete(groupId);
  }

  /** @param {string} groupId */
  isGroupAdmin(groupId) {
    return this.adminGroups.has(groupId);
  }

  /** @param {string} groupId */
  isGroupMember(groupId) {
    return this.groupMemberships.has(groupId);
  }

  /** @param {string} key @param {unknown} value */
  setMetadata(key, value) {
    this.metadata.set(key, value);
  }

  /** @param {string} key */
  getMetadata(key) {
    return this.metadata.get(key);
  }

  /** @param {number} maxAge */
  isExpired(maxAge) {
    return Date.now() - this.lastAccessed > maxAge;
  }

  getStats() {
    return {
      userId: this.userId,
      createdAt: this.createdAt,
      lastAccessed: this.lastAccessed,
      accessCount: this.accessCount,
      permissions: Array.from(this.permissions),
      groupCount: this.groupMemberships.size,
      adminGroupCount: this.adminGroups.size,
      metadataCount: this.metadata.size,
    };
  }
}

export class SessionManager {
  constructor() {
    /** @type {Map<string, UserSession>} */
    this.sessions = new Map();
    /** @type {SessionLogger|null} */
    this.logger = null;
    /** @type {import('./cache-manager.js').CacheManager|null} */
    this.cache = null;
    /** @type {import('../config/config-manager.js').ConfigManager|null} */
    this.configManager = null;
    /** @type {typeof import('../utils/utils.js')|null} */
    this.utils = null;
    this.initialized = false;
    /** @type {ReturnType<typeof setInterval>|null} */
    this.cleanupInterval = null;
  }

  async initialize() {
    this.logger = container.resolve('logger');
    this.cache = /** @type {import('./cache-manager.js').CacheManager} */ (
      container.resolve('cache')
    );
    this.configManager = /** @type {import('../config/config-manager.js').ConfigManager} */ (
      container.resolve('configManager')
    );
    this.utils = /** @type {typeof import('../utils/utils.js')} */ (container.resolve('utils'));

    this.startCleanupTimer();

    await this.loadFromCache();

    this.initialized = true;
    this.getLogger().info('Session manager initialized');
  }

  getLogger() {
    if (!this.logger) throw new Error('Session logger is not initialized');
    return this.logger;
  }

  getCache() {
    if (!this.cache) throw new Error('Session cache is not initialized');
    return this.cache;
  }

  getConfigManager() {
    if (!this.configManager) throw new Error('Session config manager is not initialized');
    return this.configManager;
  }

  getUtils() {
    if (!this.utils) throw new Error('Session utilities are not initialized');
    return this.utils;
  }

  getCacheTtl() {
    const ttl = this.getConfigManager().constant('CACHE_TTL_USER');
    if (typeof ttl !== 'number') throw new TypeError('CACHE_TTL_USER must be a number');
    return ttl;
  }

  /** @param {string} userId @param {boolean} [createIfMissing] */
  async getSession(userId, createIfMissing = true) {
    if (!this.initialized) {
      throw new Error('Session manager not initialized');
    }

    const normalizedId = this.getUtils().jid.fromUser(userId);
    if (!normalizedId) {
      throw new UnauthorizedError(userId, 'session');
    }

    let session = this.sessions.get(normalizedId);

    if (!session && createIfMissing) {
      session = new UserSession(normalizedId);
      this.sessions.set(normalizedId, session);

      await this.loadSessionFromCache(normalizedId);
      session = this.sessions.get(normalizedId);
    }

    if (session) {
      session.access();
    }

    return session;
  }

  /** @param {string} userId */
  async requireSession(userId) {
    const session = await this.getSession(userId);
    if (!session) throw new Error(`Failed to create session for ${userId}`);
    return session;
  }

  /** @param {string} userId @param {string} permission @param {{ groupId?: string }} [context] */
  async hasPermission(userId, permission, context = {}) {
    const session = await this.getSession(userId);

    if (!session) {
      return false;
    }

    if (session.hasPermission(permission)) {
      return true;
    }

    if (this.getUtils().isOwner(userId)) {
      session.addPermission('*');
      return true;
    }

    if (context.groupId && session.isGroupAdmin(context.groupId)) {
      return true;
    }

    return false;
  }

  /** @param {string} userId @param {string} permission */
  async grantPermission(userId, permission) {
    const session = await this.requireSession(userId);
    session.addPermission(permission);
    await this.saveSessionToCache(userId);

    this.getLogger().debug('Permission granted', { userId, permission });
  }

  /** @param {string} userId @param {string} permission */
  async revokePermission(userId, permission) {
    const session = await this.getSession(userId, false);
    if (session) {
      session.removePermission(permission);
      await this.saveSessionToCache(userId);

      this.getLogger().debug('Permission revoked', { userId, permission });
    }
  }

  /** @param {string} userId @param {string} groupId @param {boolean} [isAdmin] */
  async updateGroupMembership(userId, groupId, isAdmin = false) {
    const session = await this.requireSession(userId);
    session.addGroup(groupId, isAdmin);
    await this.saveSessionToCache(userId);
  }

  /** @param {string} userId @param {string} groupId */
  async removeFromGroup(userId, groupId) {
    const session = await this.getSession(userId, false);
    if (session) {
      session.removeGroup(groupId);
      await this.saveSessionToCache(userId);
    }
  }

  /** @param {string} userId @param {string} key @param {unknown} value */
  async setMetadata(userId, key, value) {
    const session = await this.requireSession(userId);
    session.setMetadata(key, value);
    await this.saveSessionToCache(userId);
  }

  /** @param {string} userId @param {string} key */
  async getMetadata(userId, key) {
    const session = await this.getSession(userId, false);
    return session ? session.getMetadata(key) : null;
  }

  /** @param {string} userId */
  async clearSession(userId) {
    const normalizedId = this.getUtils().jid.fromUser(userId);
    this.sessions.delete(normalizedId);
    await this.getCache().delete(`session:${normalizedId}`);

    this.getLogger().debug('Session cleared', { userId: normalizedId });
  }

  /** @param {string} userId */
  getSessionStats(userId) {
    const session = this.sessions.get(userId);
    return session ? session.getStats() : null;
  }

  getAllStats() {
    const uniquePermissionSet = new Set();
    const stats = {
      totalSessions: this.sessions.size,
      activeSessions: 0,
      expiredSessions: 0,
      totalAccessCount: 0,
      uniquePermissions: /** @type {string[]} */ ([]),
      totalGroupMemberships: 0,
    };

    const maxAge = this.getCacheTtl();

    for (const session of this.sessions.values()) {
      if (session.isExpired(maxAge)) {
        stats.expiredSessions++;
      } else {
        stats.activeSessions++;
      }

      stats.totalAccessCount += session.accessCount;
      stats.totalGroupMemberships += session.groupMemberships.size;

      for (const permission of session.permissions) {
        uniquePermissionSet.add(permission);
      }
    }

    stats.uniquePermissions = Array.from(uniquePermissionSet);
    return stats;
  }

  /** @param {number} [maxAge] */
  getActiveUsers(maxAge = 300000) {
    const activeUsers = [];

    for (const session of this.sessions.values()) {
      if (!session.isExpired(maxAge)) {
        activeUsers.push({
          userId: session.userId,
          lastAccessed: session.lastAccessed,
          accessCount: session.accessCount,
        });
      }
    }

    return activeUsers.sort((a, b) => b.lastAccessed - a.lastAccessed);
  }

  /** @param {string} permission */
  getUsersWithPermission(permission) {
    const users = [];

    for (const session of this.sessions.values()) {
      if (session.hasPermission(permission)) {
        users.push({
          userId: session.userId,
          permissions: Array.from(session.permissions),
        });
      }
    }

    return users;
  }

  /** @param {string} groupId */
  getGroupAdmins(groupId) {
    const admins = [];

    for (const session of this.sessions.values()) {
      if (session.isGroupAdmin(groupId)) {
        admins.push({
          userId: session.userId,
          adminGroups: Array.from(session.adminGroups),
        });
      }
    }

    return admins;
  }

  /** @param {string} userId */
  async saveSessionToCache(userId) {
    const session = this.sessions.get(userId);
    if (!session) return;

    const data = {
      userId: session.userId,
      createdAt: session.createdAt,
      lastAccessed: session.lastAccessed,
      accessCount: session.accessCount,
      permissions: Array.from(session.permissions),
      metadata: Array.from(session.metadata.entries()),
      groupMemberships: Array.from(session.groupMemberships),
      adminGroups: Array.from(session.adminGroups),
    };

    const ttl = this.getCacheTtl();
    await this.getCache().set(`session:${userId}`, data, ttl);
  }

  /** @param {string} userId */
  async loadSessionFromCache(userId) {
    try {
      const data = await this.getCache().get(`session:${userId}`);
      if (!data) return;
      if (!isSerializedUserSession(data)) {
        throw new TypeError(`Invalid cached session data for ${userId}`);
      }

      const session = new UserSession(userId);
      session.createdAt = data.createdAt;
      session.lastAccessed = data.lastAccessed;
      session.accessCount = data.accessCount;

      for (const permission of data.permissions || []) {
        session.addPermission(permission);
      }

      for (const [key, value] of data.metadata || []) {
        session.setMetadata(key, value);
      }

      for (const groupId of data.groupMemberships || []) {
        const isAdmin = data.adminGroups?.includes(groupId) || false;
        session.addGroup(groupId, isAdmin);
      }

      this.sessions.set(userId, session);
    } catch (error) {
      this.getLogger().warn('Failed to load session from cache', {
        userId,
        error: getErrorMessage(error),
      });
    }
  }

  async loadFromCache() {
    try {
      const keys = await this.getCache().keys('session:*');
      let loaded = 0;

      for (const key of keys) {
        const userId = key.replace('session:', '');
        await this.loadSessionFromCache(userId);
        loaded++;
      }

      this.getLogger().debug('Sessions loaded from cache', { loaded });
    } catch (error) {
      this.getLogger().warn('Failed to load sessions from cache', {
        error: getErrorMessage(error),
      });
    }
  }

  async cleanup() {
    const maxAge = this.getCacheTtl();
    const expired = [];

    for (const [userId, session] of this.sessions) {
      if (session.isExpired(maxAge)) {
        expired.push(userId);
      }
    }

    for (const userId of expired) {
      this.sessions.delete(userId);
      await this.getCache().delete(`session:${userId}`);
    }

    if (expired.length > 0) {
      this.getLogger().debug('Session cleanup', { expired: expired.length });
    }

    return expired.length;
  }

  startCleanupTimer() {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
    }

    this.cleanupInterval = setInterval(async () => {
      await this.cleanup();
    }, 60000);
  }

  stopCleanupTimer() {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
  }

  async exportSessions() {
    /** @type {Record<string, unknown>} */
    const sessions = {};

    for (const [userId, session] of this.sessions) {
      sessions[userId] = session.getStats();
    }

    return sessions;
  }

  async clearAllSessions() {
    this.sessions.clear();
    await this.getCache().deletePattern('session:*');

    this.getLogger().info('All sessions cleared');
  }

  async destroy() {
    this.stopCleanupTimer();
    await this.clearAllSessions();
    this.initialized = false;

    this.getLogger().info('Session manager destroyed');
  }
}

container.singleton('sessionManager', () => new SessionManager());
