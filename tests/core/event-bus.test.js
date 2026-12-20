import { EventBus } from '../../src/core/event-bus.js';
import { container } from '../../src/core/container.js';

describe('EventBus', () => {
  let eventBus;
  let logger;

  beforeEach(() => {
    eventBus = new EventBus();
    logger = {
      debug: jest.fn(),
      error: jest.fn(),
      info: jest.fn(),
    };
    eventBus.logger = logger;
  });

  test('runs middleware and emits named and wildcard events with metadata', async () => {
    const middleware = jest.fn(async (eventData) => {
      eventData.data.checked = true;
    });
    const namedListener = jest.fn();
    const wildcardListener = jest.fn();
    eventBus.use(middleware);
    eventBus.on('order.created', namedListener);
    eventBus.on('*', wildcardListener);

    await eventBus.emitEvent(
      'order.created',
      { orderId: 'order-1' },
      { correlationId: 'trace-1', source: 'checkout' },
    );

    expect(middleware).toHaveBeenCalledTimes(1);
    const eventData = namedListener.mock.calls[0][0];
    expect(eventData).toEqual({
      name: 'order.created',
      data: { orderId: 'order-1', checked: true },
      timestamp: expect.any(Number),
      correlationId: 'trace-1',
      source: 'checkout',
    });
    expect(wildcardListener).toHaveBeenCalledWith(eventData);
    expect(logger.debug).toHaveBeenCalledWith('Event emitted: order.created', {
      correlationId: 'trace-1',
      source: 'checkout',
    });
  });

  test('uses generated correlation IDs and unknown source defaults', async () => {
    const listener = jest.fn();
    eventBus.on('ping', listener);

    await eventBus.emitEvent('ping', null);

    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'ping',
        data: null,
        correlationId: expect.stringMatching(/^evt_\d+_[a-z0-9]+$/),
        source: 'unknown',
      }),
    );
  });

  test('reports middleware failures without emitting the event', async () => {
    const failure = new Error('middleware failed');
    const listener = jest.fn();
    const errorListener = jest.fn();
    eventBus.use(async () => {
      throw failure;
    });
    eventBus.on('task', listener);
    eventBus.on('event:error', errorListener);

    await eventBus.emitEvent('task', { taskId: 7 });

    expect(listener).not.toHaveBeenCalled();
    expect(errorListener).toHaveBeenCalledWith(
      expect.objectContaining({ eventName: 'task', error: failure }),
    );
    expect(logger.error).toHaveBeenCalledWith('Event processing failed: task', {
      error: 'middleware failed',
    });
  });

  test('initializes its logger from the application container', async () => {
    expect(container.has('logger')).toBe(true);

    await eventBus.initialize();

    expect(eventBus.logger).toBeDefined();
  });

  test('rejects event logging when no logger is initialized', async () => {
    eventBus.logger = null;

    await expect(eventBus.emitEvent('unlogged', {})).rejects.toThrow(
      'Event bus logger is not initialized',
    );
  });

  test('filters subscriptions and removes a subscription when unsubscribed', async () => {
    const listener = jest.fn();
    const unsubscribe = eventBus.subscribe(
      'score',
      listener,
      eventBus.createFilter({ player: 'sonic' }),
    );

    await eventBus.emitEvent('score', { player: 'tails' });
    await eventBus.emitEvent('score', { player: 'sonic' });
    unsubscribe();
    await eventBus.emitEvent('score', { player: 'sonic' });

    expect(listener).toHaveBeenCalledTimes(1);
    expect(eventBus.getStats().listenerCount).toBe(0);
  });

  test('supports one-time subscriptions and rejects invalid filter inputs', async () => {
    const listener = jest.fn();
    eventBus.subscribeOnce('ready', listener);
    await eventBus.emitEvent('ready', {});
    await eventBus.emitEvent('ready', {});

    const matches = eventBus.createFilter({ region: 'west', active: true });
    expect(matches(null)).toBe(false);
    expect(matches(['west'])).toBe(false);
    expect(matches({ data: ['west'], region: 'east', active: true })).toBe(false);
    expect(matches({ data: { region: 'west' }, active: true })).toBe(true);
    expect(matches({ data: { region: 'west' }, active: false })).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('applies both outcomes of a one-time subscription filter', async () => {
    const listener = jest.fn();
    eventBus.subscribeOnce('filtered', listener, (eventData) => eventData.data.allowed);
    await eventBus.emitEvent('filtered', { allowed: false });
    expect(listener).not.toHaveBeenCalled();

    eventBus.subscribeOnce('filtered-match', listener, (eventData) => eventData.data.allowed);
    await eventBus.emitEvent('filtered-match', { allowed: true });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('reports stats and clears listeners and middleware', () => {
    eventBus.use(jest.fn());
    eventBus.on('ready', jest.fn());
    eventBus.on('changed', jest.fn());

    expect(eventBus.getStats()).toEqual({
      listenerCount: 2,
      middlewareCount: 1,
      eventNames: ['ready', 'changed'],
    });

    eventBus.clear();

    expect(eventBus.getStats()).toEqual({
      listenerCount: 0,
      middlewareCount: 0,
      eventNames: [],
    });
    expect(logger.info).toHaveBeenCalledWith('EventBus cleared');
  });

  test('clears successfully when no logger is assigned', () => {
    eventBus.logger = null;
    eventBus.on('ready', jest.fn());

    eventBus.clear();

    expect(eventBus.getStats().listenerCount).toBe(0);
  });

  test('covers primitive and array filter edge cases', () => {
    const filter = eventBus.createFilter({ region: 'west', active: true });

    expect(filter('west')).toBe(false);
    expect(filter([])).toBe(false);
    expect(filter({ data: ['west'], region: 'west', active: true })).toBe(true);
  });

  test('allows subscribing once with a data-level filter', async () => {
    const listener = jest.fn();
    eventBus.subscribeOnce('ready', listener, (eventData) => eventData.data?.ready === true);

    await eventBus.emitEvent('ready', { ready: true });
    await eventBus.emitEvent('ready', { ready: false });

    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('subscribes without a filter', async () => {
    const listener = jest.fn();
    const unsubscribe = eventBus.subscribe('plain', listener);

    await eventBus.emitEvent('plain', { value: 1 });
    unsubscribe();

    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('resolves the registered event bus singleton', () => {
    expect(container.resolve('eventBus')).toBeInstanceOf(EventBus);
  });
});
