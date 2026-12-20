import { jest } from '@jest/globals';

jest.resetModules();

const services = new Map();
const mockContainer = {
  resolve: jest.fn((name) => {
    if (!services.has(name)) throw new Error(`Unknown mocked dependency: ${name}`);
    return services.get(name);
  }),
};
const loadModeState = jest.fn();

jest.unstable_mockModule('../../src/core/container.js', () => ({ container: mockContainer }));

for (const modulePath of [
  '../../src/utils/enhanced-logger.js',
  '../../src/commands/command-registry.js',
  '../../src/commands/middleware-pipeline.js',
  '../../src/core/message-router.js',
  '../../src/cache/cache-manager.js',
  '../../src/config/config-manager.js',
  '../../src/utils/enhanced-cooldown.js',
]) {
  jest.unstable_mockModule(modulePath, () => ({}));
}

jest.unstable_mockModule('../../src/services/mode-service.js', () => ({ loadModeState }));

const { ensureRuntimeInitialized, handleMessage } = await import('../../src/core/handler.js');

describe('runtime handler bootstrap', () => {
  beforeEach(() => {
    services.clear();
    mockContainer.resolve.mockClear();
    loadModeState.mockClear();
  });

  test('retries failed initialization, skips missing hooks, and then initializes only once', async () => {
    const order = [];
    services.set('configManager', { initialize: jest.fn(async () => order.push('config')) });
    services.set('cache', {});
    services.set('cooldownManager', { initialize: jest.fn(async () => order.push('cooldown')) });
    services.set('commandRegistry', {});
    services.set('middlewarePipeline', {
      initialize: jest.fn(async () => order.push('middleware')),
    });
    const failure = new Error('router initialization failed');
    const messageRouter = {
      initialize: jest
        .fn()
        .mockRejectedValueOnce(failure)
        .mockImplementation(async () => {
          order.push('router');
        }),
    };
    services.set('messageRouter', messageRouter);

    await expect(ensureRuntimeInitialized()).rejects.toThrow(failure);
    await ensureRuntimeInitialized();
    await ensureRuntimeInitialized();

    expect(order).toEqual([
      'config',
      'cooldown',
      'middleware',
      'config',
      'cooldown',
      'middleware',
      'router',
    ]);
    expect(loadModeState).toHaveBeenCalledTimes(2);
    expect(messageRouter.initialize).toHaveBeenCalledTimes(2);
    expect(mockContainer.resolve).toHaveBeenCalledTimes(12);
  });

  test('forwards messages to the initialized router and returns its result', async () => {
    const result = { processed: true };
    const initialize = jest.fn();
    const processMessage = jest.fn().mockResolvedValue(result);
    services.set('configManager', { initialize });
    services.set('cache', {});
    services.set('cooldownManager', {});
    services.set('commandRegistry', {});
    services.set('middlewarePipeline', {});
    services.set('messageRouter', { processMessage });
    const socket = { id: 'socket' };
    const message = { key: { id: 'message' } };

    await expect(handleMessage(socket, message)).resolves.toBe(result);
    expect(processMessage).toHaveBeenCalledWith(socket, message);
  });

  test('propagates message router failures', async () => {
    const processMessage = jest.fn().mockRejectedValue(new Error('message failed'));
    services.set('configManager', { initialize: jest.fn() });
    services.set('cache', {});
    services.set('cooldownManager', {});
    services.set('commandRegistry', {});
    services.set('middlewarePipeline', {});
    services.set('messageRouter', { processMessage });

    await expect(handleMessage({}, {})).rejects.toThrow('message failed');
  });
});
