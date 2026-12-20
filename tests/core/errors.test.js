import {
  AuthenticationError,
  CacheError,
  CommandError,
  CommandNotFoundError,
  ConfigurationError,
  ConnectionError,
  ConnectionLostError,
  CooldownError,
  DatabaseError,
  EconomyError,
  ErrorBoundary,
  ErrorFactory,
  InsufficientFundsError,
  InvalidTransactionError,
  NetworkError,
  PermissionError,
  QueryError,
  RateLimitError,
  SonicError,
  UnauthorizedError,
  ValidationError,
} from '../../src/core/errors.js';
import { container } from '../../src/core/container.js';

describe('Sonic errors', () => {
  test.each(
    [
      [new SonicError('base'), 'SONIC_ERROR', 'error'],
      [new ConfigurationError('config'), 'CONFIG_ERROR', 'fatal'],
      [new ValidationError('field', 7, 'invalid'), 'VALIDATION_ERROR', 'fatal'],
      [new DatabaseError('database'), 'DATABASE_ERROR', 'error'],
      [new ConnectionError('connection'), 'CONNECTION_ERROR', 'fatal'],
      [new QueryError('query', 'SELECT 1'), 'QUERY_ERROR', 'error'],
      [new CommandError('command'), 'COMMAND_ERROR', 'error'],
      [new CommandNotFoundError('missing'), 'COMMAND_NOT_FOUND', 'warn'],
      [new PermissionError('denied'), 'PERMISSION_ERROR', 'warn'],
      [new CooldownError('work', 1500), 'COOLDOWN_ERROR', 'info'],
      [new EconomyError('economy'), 'ECONOMY_ERROR', 'error'],
      [new InsufficientFundsError('user-1', 20, 10), 'INSUFFICIENT_FUNDS', 'warn'],
      [new InvalidTransactionError('invalid'), 'INVALID_TRANSACTION', 'warn'],
      [new NetworkError('network'), 'NETWORK_ERROR', 'error'],
      [new ConnectionLostError(), 'CONNECTION_LOST', 'warn'],
      [new RateLimitError(5, 1000), 'RATE_LIMIT', 'warn'],
      [new CacheError('cache'), 'CACHE_ERROR', 'warn'],
      [new AuthenticationError('auth'), 'AUTH_ERROR', 'error'],
      [new UnauthorizedError('user-1', 'inventory'), 'UNAUTHORIZED', 'warn'],
    ].map(([error, code, severity]) => [error.constructor.name, error, code, severity]),
  )('sets metadata for %s', (_name, error, code, severity) => {
    expect(error).toBeInstanceOf(SonicError);
    expect(error.code).toBe(code);
    expect(error.severity).toBe(severity);
    expect(error.correlationId).toEqual(expect.any(String));
    expect(error.timestamp).toEqual(expect.any(String));
    expect(error.toJSON()).toEqual(
      expect.objectContaining({
        name: error.name,
        message: error.message,
        code,
        correlationId: error.correlationId,
        timestamp: error.timestamp,
        severity,
        stack: expect.any(String),
      }),
    );
  });

  test('preserves explicit context and correlation IDs', () => {
    const context = { resource: 'balance' };
    const error = new SonicError('failed', 'CUSTOM', context, 'trace-1');

    expect(error.context).toBe(context);
    expect(error.correlationId).toBe('trace-1');
    expect(error.originalError).toBeUndefined();
  });

  test('merges subclass context without losing supplied fields', () => {
    expect(
      new ValidationError('amount', -1, 'must be positive', { requestId: 'r1' }).context,
    ).toEqual({
      field: 'amount',
      value: -1,
      requestId: 'r1',
    });
    expect(new ConnectionError('offline', { host: 'db' }).context).toEqual({
      query: null,
      host: 'db',
    });
    expect(new QueryError('failed', 'SELECT', ['id'], { requestId: 'r2' }).context).toEqual({
      query: 'SELECT',
      params: ['id'],
      requestId: 'r2',
    });
    expect(new PermissionError('denied', 'u1', 'admin', { group: 'g1' }).context).toEqual({
      command: null,
      user: 'u1',
      requiredPermission: 'admin',
      group: 'g1',
    });
  });

  test('formats cooldown and insufficient-funds messages with defaults and values', () => {
    const cooldown = new CooldownError('work', 1001);
    expect(cooldown.getUserMessage()).toContain('2 seconds');
    cooldown.context.remainingTime = undefined;
    expect(cooldown.getUserMessage()).toContain('0 seconds');

    const funds = new InsufficientFundsError('u1', 25, 4);
    expect(funds.getUserMessage()).toContain('25');
    expect(funds.getUserMessage()).toContain('4');
    funds.context.required = undefined;
    funds.context.available = undefined;
    expect(funds.getUserMessage()).toContain('need 0 but only have 0');

    expect(new RateLimitError(4, 1000).getUserMessage()).toContain('Rate limit exceeded');
  });
});

describe('ErrorFactory', () => {
  test('maps database errors by constraint, busy, and fallback cases', () => {
    expect(ErrorFactory.fromDatabaseError({ code: 'SQLITE_CONSTRAINT' }, 'INSERT')).toBeInstanceOf(
      ValidationError,
    );
    expect(ErrorFactory.fromDatabaseError({ code: 'SQLITE_BUSY' }, 'SELECT')).toMatchObject({
      message: 'Database is busy',
      context: { query: 'SELECT' },
    });
    expect(ErrorFactory.fromDatabaseError(new Error('disk failed'))).toMatchObject({
      message: 'disk failed',
      context: { query: null },
    });
    expect(ErrorFactory.fromDatabaseError(null).message).toContain('null');
    expect(ErrorFactory.fromDatabaseError('bad query').message).toBe('bad query');
  });

  test('maps network errors by code, rate limit fields, and fallback', () => {
    expect(ErrorFactory.fromNetworkError({ code: 'ECONNRESET' })).toBeInstanceOf(
      ConnectionLostError,
    );
    expect(ErrorFactory.fromNetworkError({ code: 'ENOTFOUND' })).toBeInstanceOf(
      ConnectionLostError,
    );
    expect(ErrorFactory.fromNetworkError({ status: 429, limit: 3, window: 1000 })).toBeInstanceOf(
      RateLimitError,
    );
    expect(ErrorFactory.fromNetworkError({ status: 429, limit: '3', window: 1000 })).toBeInstanceOf(
      NetworkError,
    );
    expect(ErrorFactory.fromNetworkError(new Error('offline'))).toMatchObject({
      message: 'offline',
    });
    expect(ErrorFactory.fromNetworkError('offline')).toMatchObject({ message: 'offline' });
  });

  test('adds correlation to Sonic and external errors', () => {
    const existing = new SonicError('known');
    expect(ErrorFactory.withCorrelation(existing, 'trace-2')).toBe(existing);
    expect(existing.correlationId).toBe('trace-2');

    const source = new Error('unknown');
    const wrapped = ErrorFactory.withCorrelation(source, 'trace-3');
    expect(wrapped).toMatchObject({
      message: 'unknown',
      code: 'EXTERNAL_ERROR',
      correlationId: 'trace-3',
      originalError: source,
    });
    expect(ErrorFactory.withCorrelation('external text', 'trace-4')).toMatchObject({
      message: 'external text',
      originalError: 'external text',
      correlationId: 'trace-4',
    });
  });
});

describe('ErrorBoundary', () => {
  let logger;
  let eventBus;
  let boundary;

  beforeEach(() => {
    logger = { error: jest.fn() };
    eventBus = { emitEvent: jest.fn().mockResolvedValue(undefined) };
    boundary = new ErrorBoundary(logger, eventBus);
  });

  test('logs and emits an external error with context', async () => {
    const source = new Error('unexpected');
    const result = await boundary.handleError(source, { operation: 'save' });

    expect(result).toMatchObject({ handled: true, userMessage: 'unexpected' });
    expect(result.correlationId).toEqual(expect.any(String));
    expect(logger.error).toHaveBeenCalledWith(
      'Error occurred',
      expect.objectContaining({
        context: { operation: 'save' },
        error: expect.objectContaining({ code: 'EXTERNAL_ERROR', message: 'unexpected' }),
      }),
    );
    expect(eventBus.emitEvent).toHaveBeenCalledWith(
      'error:occurred',
      expect.objectContaining({ context: { operation: 'save' }, error: expect.any(SonicError) }),
    );
    expect(boundary.errorCounts.get('SonicError')).toHaveLength(1);
  });

  test('preserves an existing SonicError and falls back when its ID was cleared', async () => {
    const known = new SonicError('known');
    known.correlationId = '';

    const result = await boundary.handleError(known);

    expect(result.correlationId).toEqual(expect.any(String));
    expect(known.originalError).toBeUndefined();
    expect(eventBus.emitEvent).toHaveBeenCalledWith(
      'error:occurred',
      expect.objectContaining({ error: known, correlationId: result.correlationId }),
    );
  });

  test('does not request action for unclassified errors and counts generic values', () => {
    expect(boundary.shouldTakeAction('unknown')).toBe(false);
    boundary.countError('unknown');
    expect(boundary.errorCounts.get('ExternalError')).toHaveLength(1);
    expect(boundary.shouldTakeAction('unknown')).toBe(false);
  });

  test('prunes errors outside the rolling time window', () => {
    jest.useFakeTimers();
    jest.setSystemTime(100000);
    boundary.countError(new CommandError('first'));
    jest.setSystemTime(161001);
    boundary.countError(new CommandError('second'));

    expect(boundary.errorCounts.get('CommandError')).toEqual([161001]);
    jest.useRealTimers();
  });

  test.each([
    [new DatabaseError('db'), 5, 'system:database-degraded'],
    [new NetworkError('network'), 3, 'system:network-degraded'],
    [new CommandError('command'), 10, 'system:command-spam'],
  ])('takes the configured action for %s after its threshold', async (error, count, eventName) => {
    for (let index = 0; index < count; index++) await boundary.handleError(error);

    expect(eventBus.emitEvent).toHaveBeenCalledWith(eventName, expect.objectContaining({ error }));
  });

  test('uses the critical-error action for an unlisted error class', async () => {
    await boundary.takeAction(new ConfigurationError('bad config'), { source: 'test' });

    expect(eventBus.emitEvent).toHaveBeenCalledWith('system:critical-error', {
      error: expect.any(ConfigurationError),
      context: { source: 'test' },
    });
  });

  test('propagates event bus failures to the caller', async () => {
    eventBus.emitEvent.mockRejectedValueOnce(new Error('event bus failed'));

    await expect(boundary.handleError(new Error('request failed'))).rejects.toThrow(
      'event bus failed',
    );
  });

  test('covers unauthorized defaults and external primitive database values', () => {
    expect(new UnauthorizedError().context).toEqual({ user: null, resource: null });
    expect(ErrorFactory.fromDatabaseError(17)).toBeInstanceOf(DatabaseError);
    expect(boundary.shouldTakeAction({ constructor: { name: 'ExternalError' } })).toBe(false);
  });

  test('resolves the registered error boundary singleton', () => {
    container.register('logger', () => ({ error: jest.fn() }));
    container.register('eventBus', () => ({ emitEvent: jest.fn() }));
    const registered = container.resolve('errorBoundary');
    expect(registered).toBeInstanceOf(ErrorBoundary);
  });

  test('covers plain values in action checks and critical fallback', async () => {
    expect(boundary.shouldTakeAction({})).toBe(false);
    await boundary.takeAction('plain value', { source: 'test' });
    expect(eventBus.emitEvent).toHaveBeenCalledWith(
      'system:critical-error',
      expect.objectContaining({ error: 'plain value' }),
    );
  });

  test('uses an empty count list for a known unobserved error class', () => {
    expect(boundary.shouldTakeAction(new DatabaseError('database'))).toBe(false);
  });
});

describe('ErrorFactory singleton', () => {
  test('is registered in the container', () => {
    expect(container.has('errorBoundary')).toBe(true);
  });
});
