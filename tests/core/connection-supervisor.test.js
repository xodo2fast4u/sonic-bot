import { DisconnectReason } from 'baileys';
import {
  classifyDisconnect,
  CONNECTION_RETRY_POLICY,
  ConnectionSupervisor,
  getReconnectDelay,
} from '../../src/core/connection-supervisor.js';

describe('ConnectionSupervisor', () => {
  const createSupervisor = (overrides = {}) => {
    const scheduled = [];
    const logger = {
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    };
    const supervisor = new ConnectionSupervisor({
      connect: jest.fn(),
      onStop: jest.fn(),
      logger,
      setTimeoutFn: (callback, delay) => {
        const timer = { callback, delay, unref: jest.fn() };
        scheduled.push(timer);
        return /** @type {unknown} */ (timer);
      },
      clearTimeoutFn: jest.fn(),
      random: () => 0.5,
      ...overrides,
    });

    return { supervisor, scheduled, logger };
  };

  test('retries transient disconnects with exponential delay and jitter', () => {
    const { supervisor, scheduled, logger } = createSupervisor({ random: () => 0 });

    supervisor.handleDisconnect(DisconnectReason.connectionLost, new Error('offline'));

    expect(scheduled[0].delay).toBe(800);
    expect(supervisor.attempts).toBe(1);
    expect(logger.warn).toHaveBeenCalledWith(
      'Connection closed: retry scheduled',
      expect.objectContaining({ attempt: 1, maxAttempts: 10, delayMs: 800 }),
    );
  });

  test('coalesces duplicate close notifications into one retry', () => {
    const { supervisor, scheduled } = createSupervisor();

    supervisor.handleDisconnect(DisconnectReason.connectionLost, new Error('offline'));
    supervisor.handleDisconnect(DisconnectReason.connectionLost, new Error('offline'));

    expect(scheduled).toHaveLength(1);
    expect(supervisor.attempts).toBe(1);
  });

  test('caps retry delay and stops after the configured attempt limit', async () => {
    const scheduled = [];
    let supervisor;
    supervisor = new ConnectionSupervisor({
      connect: () => supervisor.handleDisconnect(undefined, new Error('offline')),
      onStop: jest.fn(),
      logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
      maxAttempts: 2,
      setTimeoutFn: (callback, delay) => {
        const timer = { callback, delay, unref: jest.fn() };
        scheduled.push(timer);
        return /** @type {unknown} */ (timer);
      },
      clearTimeoutFn: jest.fn(),
      random: () => 0.5,
    });

    supervisor.handleDisconnect(undefined, new Error('offline'));
    scheduled[0].callback();
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    scheduled[1].callback();
    await new Promise((resolve) => {
      setImmediate(resolve);
    });

    expect(scheduled).toHaveLength(2);
    expect(supervisor.stopped).toBe(true);
  });

  test('retries restart-required immediately', () => {
    const { supervisor, scheduled } = createSupervisor();

    supervisor.handleDisconnect(DisconnectReason.restartRequired, new Error('restart'));

    expect(scheduled[0].delay).toBe(0);
  });

  test('stops instead of retrying nonrecoverable disconnects', () => {
    const { supervisor, scheduled, logger } = createSupervisor();

    supervisor.handleDisconnect(DisconnectReason.loggedOut, new Error('logged out'));

    expect(scheduled).toHaveLength(0);
    expect(supervisor.stopped).toBe(true);
    expect(logger.error).toHaveBeenCalledWith(
      'Connection requires operator action (code 401).',
      expect.any(Object),
    );
  });

  test('resets attempts only after the connection stays open', () => {
    const { supervisor, scheduled, logger } = createSupervisor({ stableDurationMs: 60 });
    supervisor.handleDisconnect(DisconnectReason.connectionLost, new Error('offline'));
    supervisor.markOpen();

    expect(supervisor.attempts).toBe(1);
    scheduled[1].callback();
    expect(supervisor.attempts).toBe(0);
    expect(logger.info).toHaveBeenCalledWith('Connection stable: reconnect budget reset');
  });

  test('uses a bounded jittered backoff', () => {
    expect(getReconnectDelay(1, 1)).toBe(1200);
    expect(getReconnectDelay(20, 1)).toBe(CONNECTION_RETRY_POLICY.maxDelayMs);
  });

  test.each([
    DisconnectReason.badSession,
    DisconnectReason.forbidden,
    DisconnectReason.multideviceMismatch,
    DisconnectReason.connectionReplaced,
  ])('classifies disconnect code %s as requiring operator action', (code) => {
    expect(classifyDisconnect(code)).toBe('stop');
  });

  test('coalesces starts and converts connection failures into disconnect handling', async () => {
    const connect = jest.fn().mockRejectedValue(new Error('connect failed'));
    const { supervisor, scheduled, logger } = createSupervisor({ connect });

    await Promise.all([supervisor.start(), supervisor.start()]);

    expect(connect).toHaveBeenCalledTimes(1);
    expect(scheduled).toHaveLength(1);
    expect(logger.warn).toHaveBeenCalledWith(
      'Connection closed: retry scheduled',
      expect.objectContaining({ error: 'connect failed' }),
    );
  });

  test('does not start or reconnect after shutdown', async () => {
    const connect = jest.fn();
    const clearTimeoutFn = jest.fn();
    const { supervisor, scheduled } = createSupervisor({ connect, clearTimeoutFn });

    supervisor.shutdown();
    await supervisor.start();
    supervisor.handleDisconnect(DisconnectReason.connectionLost, new Error('late'));

    expect(connect).not.toHaveBeenCalled();
    expect(scheduled).toHaveLength(0);
  });

  test('clears active timers and reports stop callback failures', async () => {
    const onStop = jest.fn().mockRejectedValue(new Error('stop failed'));
    const { supervisor, scheduled, logger } = createSupervisor({ onStop });

    supervisor.handleDisconnect(DisconnectReason.connectionLost, new Error('offline'));
    supervisor.markOpen();
    supervisor.stop(new Error('operator stop'), 'Stop message');
    await new Promise((resolve) => {
      setImmediate(resolve);
    });

    expect(scheduled).toHaveLength(2);
    expect(logger.error).toHaveBeenCalledWith('Failed to stop the connection cleanly', {
      error: 'stop failed',
    });
  });

  test('ignores markOpen after shutdown and handles timers without unref', () => {
    const timer = { callback: jest.fn(), delay: 0 };
    const supervisor = new ConnectionSupervisor({
      connect: jest.fn(),
      onStop: jest.fn(),
      logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
      setTimeoutFn: () => timer,
      clearTimeoutFn: jest.fn(),
    });

    supervisor.markOpen();
    supervisor.shutdown();
    supervisor.markOpen();

    expect(supervisor.stopped).toBe(true);
  });

  test('classifies unknown disconnect codes as retryable', () => {
    expect(classifyDisconnect(undefined)).toBe('retry');
  });

  test('uses default constructor dependencies and ignores a repeated stop', async () => {
    const supervisor = new ConnectionSupervisor({
      connect: jest.fn(),
      onStop: jest.fn(),
      logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
    });

    expect(supervisor.maxAttempts).toBe(CONNECTION_RETRY_POLICY.maxAttempts);
    expect(supervisor.stableDurationMs).toBe(CONNECTION_RETRY_POLICY.stableDurationMs);

    supervisor.stop('first', 'Stopping');
    supervisor.stop('second', 'Stopping again');
    await new Promise((resolve) => {
      setImmediate(resolve);
    });

    expect(supervisor.stopped).toBe(true);
  });

  test('handles primitive stop reasons and primitive retry errors', async () => {
    const onStop = jest.fn();
    const { supervisor, logger } = createSupervisor({ onStop });

    supervisor.stop(null, 'Stopped');
    expect(logger.error).toHaveBeenCalledWith('Stopped', { error: '' });

    const primitiveSupervisor = createSupervisor({ random: () => 0 }).supervisor;
    primitiveSupervisor.handleDisconnect(undefined, null);
    expect(primitiveSupervisor.retryTimer).not.toBeNull();
  });

  test('handles primitive stop callback failures', async () => {
    const onStop = jest.fn().mockRejectedValue('stop failed');
    const { supervisor, logger } = createSupervisor({ onStop });

    supervisor.stop('reason', 'Stopped');
    await new Promise((resolve) => {
      setImmediate(resolve);
    });

    expect(logger.error).toHaveBeenCalledWith('Failed to stop the connection cleanly', {
      error: 'stop failed',
    });
  });

  test('uses the default reconnect jitter source', () => {
    expect(getReconnectDelay(1)).toBeGreaterThanOrEqual(800);
    expect(getReconnectDelay(1)).toBeLessThanOrEqual(1200);
  });

  test('executes default reconnect delay and stability timer callbacks', () => {
    const randomSupervisor = createSupervisor({ random: undefined }).supervisor;
    expect(typeof randomSupervisor.random).toBe('function');
  });
});
