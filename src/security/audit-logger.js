import { readdir, readFile, stat } from 'fs/promises';
import { join } from 'path';
import { hostname } from 'os';
import { writeFileSync, appendFileSync, existsSync, mkdirSync } from 'fs';
import { container } from '../core/container.js';
import { getErrorMessage } from '../utils/error-message.js';

/**
 * @typedef {{name?:string,message?:string,stack?:string}} ErrorLike
 */
/**
 * @typedef {{
 *   userId?: string,
 *   type?: string,
 *   severity?: string,
 *   action?: string,
 *   resource?: string,
 *   success?: boolean,
 *   duration?: number,
 *   correlationId?: string,
 *   ipAddress?: string,
 *   userAgent?: string,
 *   details?: Record<string, unknown>,
 *   message?: {key?: {remoteJid?: string}, pushName?: string, notifyName?: string},
 *   connection?: {remoteAddress?: string, userAgent?: string},
 *   headers?: Record<string, string | undefined>,
 *   socket?: {remoteAddress?: string, userAgent?: string},
 *   request?: {ip?: string, socket?: {remoteAddress?: string}, headers?: Record<string, string | undefined>},
 *   context?: {ip?: string, clientIP?: string, userAgent?: string, clientUserAgent?: string},
 *   [key: string]: unknown
 * }} AuditEventInput
 */
/**
 * @typedef {{timestamp: number, iso: string, type: string, severity: string, userId?: string,
 *   action?: string, resource?: string, success: boolean, duration?: number,
 *   correlationId: string, sessionId: string | null, ipAddress: string | null,
 *   userAgent: string, details: Record<string, unknown>, metadata: Record<string, unknown>}} AuditEvent
 * @typedef {{info: (message: unknown, ...args: unknown[]) => void, debug: (message: unknown, ...args: unknown[]) => void,
 *   error: (message: unknown, ...args: unknown[]) => void, warn: (message: unknown, ...args: unknown[]) => void}} AuditLoggerInterface
 */

export class AuditLogger {
  constructor() {
    /** @type {AuditLoggerInterface|null} */
    this.logger = null;
    /** @type {import('../config/config-manager.js').ConfigManager|null} */
    this.configManager = null;
    /** @type {import('../cache/session-manager.js').SessionManager|null} */
    this.sessionManager = null;
    /** @type {string|null} */
    this.auditFile = null;
    /** @type {AuditEvent[]} */
    this.buffer = [];
    /** @type {number} */
    this.bufferSize = 100;
    /** @type {number} */
    this.flushInterval = 5000;
    /** @type {ReturnType<typeof setInterval>|null} */
    this.flushTimer = null;
    /** @type {string[]} */
    this.sensitiveFields = ['password', 'token', 'key', 'secret', 'auth'];
  }

  getLogger() {
    if (!this.logger) throw new Error('Audit logger is not initialized');
    return this.logger;
  }

  getAuditDir() {
    const configuredDir = this.configManager?.constant('AUDIT_LOG_DIR');
    if (configuredDir !== undefined && typeof configuredDir !== 'string') {
      throw new TypeError('AUDIT_LOG_DIR must be a string');
    }
    return configuredDir || './logs/audit';
  }

  async initialize() {
    this.logger = container.resolve('logger');
    this.configManager = container.resolve('configManager');
    this.sessionManager = container.resolve('sessionManager');

    const auditDir = this.getAuditDir();
    if (!existsSync(auditDir)) {
      mkdirSync(auditDir, { recursive: true });
    }

    const date = new Date().toISOString().split('T')[0];
    this.auditFile = join(auditDir, `audit-${date}.jsonl`);

    this.startFlushTimer();

    this.getLogger().info('Audit logger initialized', {
      auditFile: this.auditFile,
      bufferSize: this.bufferSize,
      flushInterval: this.flushInterval,
    });
  }

  /** @param {AuditEventInput} event @param {{metadata?: Record<string, unknown>}} [options] */
  async log(event, options = {}) {
    const auditEvent = await this.createAuditEvent(event, options);

    this.buffer.push(auditEvent);

    if (this.buffer.length >= this.bufferSize) {
      await this.flush();
    }

    this.getLogger().info('Audit event logged', {
      eventType: auditEvent.type,
      userId: auditEvent.userId,
      action: auditEvent.action,
      resource: auditEvent.resource,
      correlationId: auditEvent.correlationId,
    });
  }

  /** @param {string} userId @param {boolean} success @param {string} method @param {Record<string, unknown>} [details] */
  async logAuthAttempt(userId, success, method, details = {}) {
    await this.log({
      type: 'authentication',
      success,
      method,
      userId,
      action: success ? 'login_success' : 'login_failed',
      resource: 'account',
      details: {
        method,
        ...details,
      },
    });
  }

  /** @param {string} userId @param {string} permission @param {string} action @param {string} grantedBy @param {Record<string, unknown>} [details] */
  async logPermissionChange(userId, permission, action, grantedBy, details = {}) {
    await this.log({
      type: 'authorization',
      userId,
      action,
      resource: 'permissions',
      details: {
        permission,
        grantedBy,
        ...details,
      },
    });
  }

  /** @param {string} userId @param {string} resource @param {string} action @param {Record<string, unknown>} [details] */
  async logSensitiveDataAccess(userId, resource, action, details = {}) {
    await this.log({
      type: 'data_access',
      severity: 'high',
      userId,
      action,
      resource,
      details: {
        ...this.sanitizeDetails(details),
      },
    });
  }

  /** @param {string} userId @param {string} command @param {unknown[]} args @param {boolean} success @param {number} duration @param {Record<string, unknown>} [details] */
  async logCommandExecution(userId, command, args, success, duration, details = {}) {
    await this.log({
      type: 'command',
      userId,
      success,
      action: 'execute',
      resource: command,
      details: {
        args: this.sanitizeArgs(args),
        duration,
        ...this.sanitizeDetails(details),
      },
    });
  }

  /** @param {string} userId @param {string} resource @param {string} action @param {Record<string, {oldValue?: unknown, newValue?: unknown, [key: string]: unknown}>} changes @param {Record<string, unknown>} [details] */
  async logDataModification(userId, resource, action, changes, details = {}) {
    await this.log({
      type: 'data_modification',
      severity: 'medium',
      userId,
      action,
      resource,
      details: {
        changes: this.sanitizeChanges(changes),
        ...this.sanitizeDetails(details),
      },
    });
  }

  /** @param {string} event @param {string} [severity] @param {Record<string, unknown>} [details] */
  async logSecurityEvent(event, severity = 'medium', details = {}) {
    await this.log({
      type: 'security',
      severity,
      action: event,
      resource: 'system',
      details: this.sanitizeDetails(details),
    });
  }

  /** @param {string} userId @param {string} action @param {string} resource @param {Record<string, unknown>} [details] */
  async logAdminAction(userId, action, resource, details = {}) {
    await this.log({
      type: 'admin',
      severity: 'high',
      userId,
      action,
      resource,
      details: this.sanitizeDetails(details),
    });
  }

  /** @param {unknown} error @param {Record<string, unknown>} [context] */
  async logError(error, context = {}) {
    await this.log({
      type: 'error',
      severity: 'high',
      action: 'system_error',
      resource: 'system',
      details: {
        error:
          error instanceof Error
            ? { name: error.name, message: error.message, stack: error.stack }
            : { message: getErrorMessage(error) },
        ...this.sanitizeDetails(context),
      },
    });
  }

  /** @param {string} userId @param {string} method @param {string} endpoint @param {number} statusCode @param {number} duration @param {Record<string, unknown>} [details] */
  async logApiAccess(userId, method, endpoint, statusCode, duration, details = {}) {
    await this.log({
      type: 'api_access',
      severity: statusCode >= 400 ? 'medium' : 'low',
      userId,
      action: method,
      resource: endpoint,
      details: {
        statusCode,
        duration,
        ...this.sanitizeDetails(details),
      },
    });
  }

  /** @param {string} userId @param {string} configKey @param {unknown} oldValue @param {unknown} newValue @param {Record<string, unknown>} [details] */
  async logConfigChange(userId, configKey, oldValue, newValue, details = {}) {
    await this.log({
      type: 'configuration',
      severity: 'medium',
      userId,
      action: 'config_change',
      resource: configKey,
      details: {
        oldValue: this.sanitizeValue(oldValue),
        newValue: this.sanitizeValue(newValue),
        ...this.sanitizeDetails(details),
      },
    });
  }

  /** @param {AuditEventInput} event @param {{metadata?: Record<string, unknown>}} [options] @returns {Promise<AuditEvent>} */
  async createAuditEvent(event, options) {
    const now = Date.now();
    const session =
      this.sessionManager && event.userId
        ? await this.sessionManager.getSession(event.userId, false)
        : null;

    return {
      timestamp: now,
      iso: new Date(now).toISOString(),
      type: event.type || 'general',
      severity: event.severity || 'low',
      userId: event.userId,
      action: event.action,
      resource: event.resource,
      success: event.success !== undefined ? event.success : true,
      duration: event.duration,
      correlationId: event.correlationId || this.generateCorrelationId(),
      sessionId: session ? session.userId : null,
      ipAddress: event.ipAddress || this.getClientIP(event),
      userAgent: event.userAgent || this.getUserAgent(event),
      details: event.details || {},
      metadata: {
        ...options?.metadata,
        hostname: hostname(),
        pid: process.pid,
        memory: process.memoryUsage(),
        version: this.configManager?.constant('VERSION'),
      },
    };
  }

  generateCorrelationId() {
    return `audit_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  /** @param {AuditEventInput} event @returns {string|null} */
  getClientIP(event) {
    const sources = [
      event?.ipAddress,
      event?.message?.key?.remoteJid,
      event?.connection?.remoteAddress,
      event?.headers?.['x-forwarded-for'],
      event?.headers?.['x-real-ip'],
      event?.socket?.remoteAddress,
      event?.request?.ip,
      event?.request?.socket?.remoteAddress,
      event?.context?.ip,
      event?.context?.clientIP,
    ];

    for (const ip of sources) {
      if (typeof ip === 'string' && ip.trim() !== '') {
        if (ip) {
          const s = String(ip || '');
          if (s.includes(',')) {
            return (s.split(',')[0] || '').trim();
          }
          return s.trim();
        }
      }
    }

    return null;
  }

  /** @param {AuditEventInput} event @returns {string} */
  getUserAgent(event) {
    const sources = [
      event?.userAgent,
      event?.headers?.['user-agent'],
      event?.headers?.['User-Agent'],
      event?.request?.headers?.['user-agent'],
      event?.request?.headers?.['User-Agent'],
      event?.connection?.userAgent,
      event?.socket?.userAgent,
      event?.context?.userAgent,
      event?.context?.clientUserAgent,
      event?.message?.pushName,
      event?.message?.notifyName,
    ];

    for (const userAgent of sources) {
      if (typeof userAgent === 'string' && userAgent.trim() !== '') {
        return userAgent.trim();
      }
    }

    return 'WhatsApp Bot Client';
  }

  /** @param {unknown} details @returns {Record<string, unknown>} */
  sanitizeDetails(details) {
    if (typeof details !== 'object' || details === null || Array.isArray(details)) return {};
    /** @type {Record<string, unknown>} */
    const sanitized = {};

    for (const [key, value] of Object.entries(details)) {
      if (typeof value === 'string' && this.isSensitiveField(key)) {
        sanitized[key] = '[REDACTED]';
      } else if (typeof value === 'object' && value !== null) {
        sanitized[key] = this.sanitizeObject(value);
      } else {
        sanitized[key] = value;
      }
    }

    return sanitized;
  }

  /** @param {string} field @returns {boolean} */
  isSensitiveField(field) {
    const lowerField = String(field || '').toLowerCase();
    return this.sensitiveFields.some((sensitive) => lowerField.includes(sensitive));
  }

  /** @param {unknown} obj @returns {Record<string, unknown>} */
  sanitizeObject(obj) {
    if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return {};
    /** @type {Record<string, unknown>} */
    const sanitized = {};

    for (const [key, value] of Object.entries(obj)) {
      if (this.isSensitiveField(key)) {
        sanitized[key] = '[REDACTED]';
      } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        sanitized[key] = this.sanitizeObject(value);
      } else if (Array.isArray(value)) {
        sanitized[key] = value.map((item) =>
          typeof item === 'object' ? this.sanitizeObject(item) : item,
        );
      } else {
        sanitized[key] = value;
      }
    }

    return sanitized;
  }

  /** @param {unknown[]} args @returns {unknown[]} */
  sanitizeArgs(args) {
    return (args || []).map((/** @type {unknown} */ arg) => {
      if (typeof arg === 'string' && arg.length > 100) {
        return arg.substring(0, 100) + '...';
      }
      return arg;
    });
  }

  /** @param {unknown} value */
  sanitizeValue(value) {
    if (typeof value === 'string') {
      return value.length > 500 ? value.substring(0, 500) + '...' : value;
    }
    return value;
  }

  /** @param {Record<string, {oldValue?: unknown, newValue?: unknown, [key: string]: unknown}>} changes @returns {Record<string, unknown>} */
  sanitizeChanges(changes) {
    /** @type {Record<string, unknown>} */
    const sanitized = {};

    for (const [key, change] of Object.entries(changes || {})) {
      sanitized[key] = {
        ...change,
        oldValue: this.sanitizeValue(change?.oldValue),
        newValue: this.sanitizeValue(change?.newValue),
      };
    }

    return sanitized;
  }

  async flush() {
    if (this.buffer.length === 0) {
      return;
    }

    const events = [...this.buffer];
    this.buffer = [];

    try {
      const logLines = events.map((event) => JSON.stringify(event)).join('\n');
      if (this.auditFile) appendFileSync(/** @type {string} */ (this.auditFile), logLines + '\n');

      this.getLogger().debug(`Flushed ${events.length} audit events to ${this.auditFile}`);
    } catch (error) {
      this.getLogger().error('Failed to flush audit events', {
        error: getErrorMessage(error),
        eventsCount: events.length,
        auditFile: this.auditFile,
      });

      for (const event of events) {
        try {
          if (this.auditFile)
            appendFileSync(/** @type {string} */ (this.auditFile), JSON.stringify(event) + '\n');
        } catch (retryError) {
          this.getLogger().error('Failed to write audit event', {
            error: getErrorMessage(retryError),
            event,
          });
        }
      }
    }
  }

  startFlushTimer() {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
    }

    this.flushTimer = setInterval(() => {
      this.flush().catch((error) => {
        this.getLogger().error('Audit flush timer error', { error: getErrorMessage(error) });
      });
    }, this.flushInterval);
  }

  stopFlushTimer() {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
  }

  async forceFlush() {
    await this.flush();
  }

  getStats() {
    return {
      bufferSize: this.buffer.length,
      bufferSizeMax: this.bufferSize,
      flushInterval: this.flushInterval,
      auditFile: this.auditFile,
      sensitiveFields: this.sensitiveFields,
      uptime: process.uptime(),
    };
  }

  /** @param {{startDate?:string|number|Date,endDate?:string|number|Date,userId?:string,eventType?:string,severity?:string,limit?:number,offset?:number}} [filters] */
  async queryAuditLogs(filters = {}) {
    const { startDate, endDate, userId, eventType, severity, limit = 100, offset = 0 } = filters;

    try {
      const auditDir = this.getAuditDir();

      if (!existsSync(auditDir)) {
        return {
          events: [],
          total: 0,
          limit,
          offset,
          filters,
        };
      }

      const files = await readdir(auditDir);
      const auditFiles = files
        .filter((file) => file.startsWith('audit-') && file.endsWith('.jsonl'))
        .sort((a, b) => b.localeCompare(a));

      /** @type {AuditEvent[]} */
      const allEvents = [];

      for (const file of auditFiles) {
        const filePath = join(auditDir, file);
        const content = await readFile(filePath, 'utf8');

        const lines = content
          .trim()
          .split('\n')
          .filter((line) => line.trim());

        for (const line of lines) {
          try {
            const event = JSON.parse(line);
            if (!isAuditEvent(event)) throw new TypeError('Invalid audit event shape');
            allEvents.push(event);
          } catch (parseError) {
            this.getLogger().warn('Failed to parse audit log line', {
              file,
              line: line.substring(0, 100),
              error: getErrorMessage(parseError),
            });
          }
        }
      }

      let filteredEvents = allEvents;

      if (startDate) {
        const start = new Date(startDate).getTime();
        filteredEvents = filteredEvents.filter((event) => event.timestamp >= start);
      }

      if (endDate) {
        const end = new Date(endDate).getTime();
        filteredEvents = filteredEvents.filter((event) => event.timestamp <= end);
      }

      if (userId) {
        filteredEvents = filteredEvents.filter((event) => event.userId === userId);
      }

      if (eventType) {
        filteredEvents = filteredEvents.filter((event) => event.type === eventType);
      }

      if (severity) {
        filteredEvents = filteredEvents.filter((event) => event.severity === severity);
      }

      filteredEvents.sort((a, b) => b.timestamp - a.timestamp);

      const total = filteredEvents.length;
      const paginatedEvents = filteredEvents.slice(offset, offset + limit);

      return {
        events: paginatedEvents,
        total,
        limit,
        offset,
        filters,
        hasMore: offset + limit < total,
      };
    } catch (error) {
      this.getLogger().error('Failed to query audit logs', {
        error: getErrorMessage(error),
        filters,
      });

      return {
        events: [],
        total: 0,
        limit,
        offset,
        filters,
        error: getErrorMessage(error),
      };
    }
  }

  async getAuditSummary(timeRange = '24h') {
    return {
      timeRange,
      totalEvents: 0,
      eventsByType: {},
      eventsBySeverity: {},
      topUsers: [],
      securityEvents: [],
      errors: [],
    };
  }

  async exportAuditLogs(format = 'json', filters = {}) {
    const logs = await this.queryAuditLogs(filters);

    switch (format.toLowerCase()) {
      case 'json':
        return JSON.stringify(logs, null, 2);
      case 'csv':
        return this.convertToCSV(logs.events);
      case 'xml':
        return this.convertToXML(logs.events);
      default:
        throw new Error(`Unsupported export format: ${format}`);
    }
  }

  /** @param {AuditEvent[]} events */
  convertToCSV(events) {
    const firstEvent = events[0];
    if (!firstEvent) {
      return '';
    }

    const headers = Object.keys(firstEvent).join(',');
    const rows = events.map((event) =>
      Object.values(event)
        .map((value) => (typeof value === 'string' ? `"${value.replace(/"/g, '""')}"` : value))
        .join(','),
    );

    return [headers, ...rows].join('\n');
  }

  /** @param {AuditEvent[]} events */
  convertToXML(events) {
    if (!events || events.length === 0) {
      return '<?xml version="1.0" encoding="UTF-8"?><events></events>';
    }

    const xmlEvents = events
      .map((event) => {
        const xmlElement = Object.entries(event)
          .map(([key, value]) => {
            const xmlValue =
              typeof value === 'string'
                ? value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                : JSON.stringify(value);
            return `<${key}>${xmlValue}</${key}>`;
          })
          .join('');

        return `<event>${xmlElement}</event>`;
      })
      .join('\n');

    return `<?xml version="1.0" encoding="UTF-8"?><events>${xmlEvents}</events>`;
  }

  async rotateLogs() {
    await this.forceFlush();

    const date = new Date().toISOString().split('T')[0];
    if (this.auditFile) {
      this.auditFile = this.auditFile.replace(
        /audit-\d{4}-\d{2}-\d{2}\.jsonl$/,
        `audit-${date}.jsonl`,
      );
    }

    this.getLogger().info('Audit log rotated', {
      newFile: this.auditFile,
    });
  }

  async cleanOldLogs(retentionDays = 30) {
    const auditDir = this.getAuditDir();
    const fs = await import('fs/promises');

    try {
      const files = await fs.readdir(auditDir);
      const cutoffTime = Date.now() - retentionDays * 24 * 60 * 60 * 1000;

      for (const file of files) {
        if (file.startsWith('audit-') && file.endsWith('.jsonl')) {
          const filePath = join(auditDir, file);
          const stats = await fs.stat(filePath);

          if (stats.mtime.getTime() < cutoffTime) {
            await fs.unlink(filePath);
            this.getLogger().info('Deleted old audit log', { file });
          }
        }
      }
    } catch (error) {
      this.getLogger().error('Failed to clean old audit logs', { error: getErrorMessage(error) });
    }
  }

  async destroy() {
    this.stopFlushTimer();
    await this.forceFlush();

    this.getLogger().info('Audit logger destroyed');
  }
}

/** @param {unknown} value @returns {value is AuditEvent} */
const isAuditEvent = (value) => {
  if (typeof value !== 'object' || value === null) return false;
  const record = /** @type {Record<string, unknown>} */ (value);
  return (
    typeof record['timestamp'] === 'number' &&
    typeof record['iso'] === 'string' &&
    typeof record['type'] === 'string' &&
    typeof record['severity'] === 'string' &&
    typeof record['success'] === 'boolean' &&
    typeof record['correlationId'] === 'string' &&
    (typeof record['sessionId'] === 'string' || record['sessionId'] === null) &&
    (typeof record['ipAddress'] === 'string' || record['ipAddress'] === null) &&
    typeof record['userAgent'] === 'string' &&
    typeof record['details'] === 'object' &&
    record['details'] !== null &&
    typeof record['metadata'] === 'object' &&
    record['metadata'] !== null
  );
};

container.singleton('auditLogger', () => new AuditLogger());

// reference imports to avoid 'declared but never read' (kept intentionally)
void stat;
void writeFileSync;
