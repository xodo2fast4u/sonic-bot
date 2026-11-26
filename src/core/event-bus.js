import { EventEmitter } from 'events';
import { container } from './container.js';
import { getErrorMessage } from '../utils/error-message.js';

/**
 * @typedef {{
 *   debug: (message: string, data?: Record<string, unknown>) => void,
 *   error: (message: string, data?: Record<string, unknown>) => void,
 *   info: (message: string, data?: Record<string, unknown>) => void
 * }} EventBusLogger
 */

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * @param {EventBusLogger|null} logger
 * @returns {EventBusLogger}
 */
function requireLogger(logger) {
  if (!logger) {
    throw new Error('Event bus logger is not initialized');
  }
  return logger;
}

export class EventBus extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(100);
    /** @type {Array<(eventData: unknown) => void | Promise<void>>} */
    this.middleware = [];
    /** @type {EventBusLogger|null} */
    this.logger = null;
  }

  async initialize() {
    this.logger = container.resolve('logger');
    requireLogger(this.logger).info('EventBus initialized');
  }

  /** @param {(eventData: unknown) => void | Promise<void>} middleware */
  use(middleware) {
    this.middleware.push(middleware);
    return this;
  }

  /**
   * @param {string} eventName
   * @param {unknown} data
   * @param {{ correlationId?: string; source?: string }} [options]
   */
  async emitEvent(eventName, data, options = {}) {
    const eventData = {
      name: eventName,
      data,
      timestamp: Date.now(),
      correlationId: options.correlationId || this.generateCorrelationId(),
      source: options.source || 'unknown',
    };

    try {
      for (const middleware of this.middleware) {
        await middleware(eventData);
      }

      this.emit(eventName, eventData);
      this.emit('*', eventData);

      requireLogger(this.logger).debug(`Event emitted: ${eventName}`, {
        correlationId: eventData.correlationId,
        source: eventData.source,
      });
    } catch (error) {
      requireLogger(this.logger).error(`Event processing failed: ${eventName}`, {
        error: getErrorMessage(error),
      });
      this.emit('event:error', { eventName, error, eventData });
    }
  }

  /**
   * @param {string} eventName
   * @param {(eventData: unknown) => void} listener
   * @param {((eventData: unknown) => boolean)|null} [filter]
   */
  subscribe(eventName, listener, filter = null) {
    /** @param {unknown} eventData */
    const wrappedListener = (eventData) => {
      if (typeof filter === 'function' && !filter(eventData)) {
        return;
      }
      listener(eventData);
    };

    this.on(eventName, wrappedListener);

    return () => {
      this.off(eventName, wrappedListener);
    };
  }

  /**
   * @param {string} eventName
   * @param {(eventData: unknown) => void} listener
   * @param {((eventData: unknown) => boolean)|null} [filter]
   */
  subscribeOnce(eventName, listener, filter = null) {
    /** @param {unknown} eventData */
    const wrappedListener = (eventData) => {
      if (typeof filter === 'function' && !filter(eventData)) {
        return;
      }
      listener(eventData);
    };

    this.once(eventName, wrappedListener);
  }

  /** @param {Record<string, unknown>} conditions */
  createFilter(conditions) {
    /** @param {unknown} eventData */
    return (eventData) => {
      if (!isRecord(eventData)) return false;
      return Object.entries(conditions).every(([key, value]) => {
        const data = eventData['data'];
        return eventData[key] === value || (isRecord(data) && data[key] === value);
      });
    };
  }

  generateCorrelationId() {
    return `evt_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  getStats() {
    return {
      listenerCount: this.eventNames().reduce(
        (count, eventName) => count + this.listenerCount(eventName),
        0,
      ),
      middlewareCount: this.middleware.length,
      eventNames: this.eventNames(),
    };
  }

  clear() {
    this.removeAllListeners();
    this.middleware = [];
    this.logger?.info('EventBus cleared');
  }
}

container.singleton('eventBus', () => new EventBus());
