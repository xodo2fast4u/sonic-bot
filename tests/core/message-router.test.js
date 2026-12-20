import { jest } from '@jest/globals';

jest.resetModules();

const services = new Map();
const singletonFactories = new Map();
const mockContainer = {
  resolve: jest.fn((name) => {
    if (services.has(name)) return services.get(name);
    if (singletonFactories.has(name)) {
      const singleton = singletonFactories.get(name)(mockContainer);
      services.set(name, singleton);
      return singleton;
    }
    throw new Error(`Unknown dependency: ${name}`);
  }),
  singleton: jest.fn((name, factory) => singletonFactories.set(name, factory)),
};
const mockExtractMessageContent = jest.fn();
const mockIsStatus = jest.fn(() => false);
const mockGetSender = jest.fn(() => 'user@s.whatsapp.net');
const mockIsOwner = jest.fn(() => false);
const mockIsUserBanned = jest.fn(() => false);
const mockSend = {
  text: jest.fn(async () => undefined),
  mention: jest.fn(async () => undefined),
  contact: jest.fn(async () => undefined),
  react: jest.fn(async () => undefined),
  edit: jest.fn(async () => undefined),
  image: jest.fn(async () => undefined),
  sticker: jest.fn(async () => undefined),
  voice: jest.fn(async () => undefined),
};

class MockMiddlewareContext {
  constructor(helpers, args, command, sender, msg) {
    this.helpers = helpers;
    this.args = args;
    this.command = command;
    this.sender = sender;
    this.msg = msg;
    this.stopped = false;
    this.values = new Map();
  }

  set(key, value) {
    this.values.set(key, value);
  }
}

jest.unstable_mockModule('baileys', () => ({ extractMessageContent: mockExtractMessageContent }));
jest.unstable_mockModule('../../src/core/container.js', () => ({ container: mockContainer }));
jest.unstable_mockModule('../../src/config/config.js', () => ({ config: { prefix: '.' } }));
jest.unstable_mockModule('../../src/commands/middleware-pipeline.js', () => ({
  MiddlewareContext: MockMiddlewareContext,
}));
jest.unstable_mockModule('../../src/commands/command-registry.js', () => ({}));
jest.unstable_mockModule('../../src/utils/utils.js', () => ({
  isOwner: mockIsOwner,
  jid: { isStatus: mockIsStatus, getSender: mockGetSender },
  send: mockSend,
}));
jest.unstable_mockModule('../../src/services/ban-service.js', () => ({
  isUserBanned: mockIsUserBanned,
}));
jest.unstable_mockModule('../../src/utils/error-message.js', () => ({
  getErrorMessage: (error) => (error instanceof Error ? error.message : String(error)),
}));

const { MessageRouter } = await import('../../src/core/message-router.js');

const makeLogger = (withCorrelation = false) => ({
  info: jest.fn(),
  error: jest.fn(),
  ...(withCorrelation ? { withCorrelationId: jest.fn(async (_id, callback) => callback()) } : {}),
});

const makeMessage = (overrides = {}) => ({
  key: { remoteJid: 'chat@g.us', participant: 'user@s.whatsapp.net', id: 'm1' },
  message: { conversation: '.ping' },
  ...overrides,
});

const setupRouter = (options = {}) => {
  const logger = options.logger || makeLogger();
  const commandRegistry = options.commandRegistry || {
    initialize: jest.fn(async () => undefined),
    get: jest.fn(async () => undefined),
    commands: new Map(),
  };
  const middlewarePipeline = options.middlewarePipeline || {
    initialize: jest.fn(async () => undefined),
    middlewares: [],
    execute: jest.fn(async () => undefined),
  };
  const cooldownManager = Object.prototype.hasOwnProperty.call(options, 'cooldownManager')
    ? options.cooldownManager
    : { initialize: jest.fn(async () => undefined) };
  services.set('logger', logger);
  services.set('commandRegistry', commandRegistry);
  services.set('middlewarePipeline', middlewarePipeline);
  services.set('cooldownManager', cooldownManager);
  const router = new MessageRouter({ commandRegistry, middlewarePipeline });
  router.logger = logger;
  router.cooldownManager = cooldownManager;
  return {
    router,
    logger,
    commandRegistry,
    middlewarePipeline,
    cooldownManager,
  };
};

describe('MessageRouter', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    services.clear();
    mockExtractMessageContent.mockReturnValue(undefined);
    mockIsStatus.mockReturnValue(false);
    mockGetSender.mockReturnValue('user@s.whatsapp.net');
    mockIsOwner.mockReturnValue(false);
    mockIsUserBanned.mockReturnValue(false);
    for (const method of Object.values(mockSend)) method.mockResolvedValue(undefined);
  });

  test('initializes dependencies once and exposes middleware statistics', async () => {
    const { router, logger, commandRegistry, middlewarePipeline, cooldownManager } = setupRouter();
    middlewarePipeline.middlewares.push(jest.fn());

    await router.initialize();
    await router.initialize();

    expect(cooldownManager.initialize).toHaveBeenCalledTimes(1);
    expect(commandRegistry.initialize).toHaveBeenCalledTimes(1);
    expect(middlewarePipeline.initialize).toHaveBeenCalledTimes(1);
    expect(router.middlewares).toBe(middlewarePipeline.middlewares);
    expect(logger.info).toHaveBeenCalledWith('MessageRouter initialized');
    expect(router.getStats()).toEqual({
      middlewareCount: 1,
      registeredCommands: 0,
      uptime: expect.any(Number),
    });
  });

  test('requires dependencies during initialization', async () => {
    const { router } = setupRouter({ cooldownManager: null });
    services.delete('cooldownManager');

    await expect(router.initialize()).rejects.toThrow('Unknown dependency: cooldownManager');
  });

  test('processes through correlation context when available and handles outer errors', async () => {
    const logger = makeLogger(true);
    const { router } = setupRouter({ logger });
    const processCommand = jest.spyOn(router, 'processCommand').mockResolvedValue(undefined);
    const message = makeMessage();

    await router.processMessage({ id: 'socket' }, message);

    expect(logger.withCorrelationId).toHaveBeenCalledWith(
      expect.stringMatching(/^msg_\d+_[a-z0-9]+$/),
      expect.any(Function),
    );
    expect(processCommand).toHaveBeenCalledWith(
      expect.objectContaining({ sonic: { id: 'socket' }, msg: message }),
    );

    processCommand.mockRejectedValueOnce(new Error('router failed'));
    const errors = jest.fn();
    router.on('router:error', errors);
    await router.processMessage({}, message);
    expect(logger.error).toHaveBeenCalledWith(
      'Message routing error:',
      expect.objectContaining({ error: 'router failed', messageId: 'm1' }),
    );
    expect(errors).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['no message', { key: { remoteJid: 'chat@g.us' }, message: null }],
    ['no remote JID', { key: {}, message: { conversation: '.ping' } }],
    ['status JID', { key: { remoteJid: 'status@broadcast' }, message: { conversation: '.ping' } }],
  ])('ignores %s messages', async (_label, message) => {
    if (message.key.remoteJid === 'status@broadcast') mockIsStatus.mockReturnValue(true);
    const { router, commandRegistry } = setupRouter();
    await router.processCommand({ sonic: {}, msg: message, correlationId: 'c1' });
    expect(commandRegistry.get).not.toHaveBeenCalled();
  });

  test('ignores non-command text, empty commands, banned users, and unknown commands', async () => {
    const { router, commandRegistry } = setupRouter();
    await router.processCommand({
      sonic: {},
      msg: makeMessage({ message: { conversation: 'hello' } }),
      correlationId: 'c1',
    });
    await router.processCommand({
      sonic: {},
      msg: makeMessage({ message: { conversation: '.' } }),
      correlationId: 'c2',
    });
    expect(commandRegistry.get).not.toHaveBeenCalled();

    mockIsUserBanned.mockReturnValue(true);
    await router.processCommand({ sonic: {}, msg: makeMessage(), correlationId: 'c3' });
    expect(commandRegistry.get).not.toHaveBeenCalled();

    mockIsOwner.mockReturnValue(true);
    mockIsUserBanned.mockReturnValue(false);
    await router.processCommand({ sonic: {}, msg: makeMessage(), correlationId: 'c4' });
    expect(commandRegistry.get).toHaveBeenCalledWith('ping');
  });

  test('allows an owner to pass the banned-user check and runs the command', async () => {
    const command = { cmd: ['ping'], desc: 'Ping', run: jest.fn() };
    const { router, commandRegistry, middlewarePipeline } = setupRouter();
    commandRegistry.get.mockResolvedValue(command);
    mockIsUserBanned.mockReturnValue(true);
    mockIsOwner.mockReturnValue(true);
    const executed = jest.fn();
    router.on('command:executed', executed);

    await router.processCommand({ sonic: {}, msg: makeMessage(), correlationId: 'c1' });

    expect(middlewarePipeline.execute).toHaveBeenCalledWith(expect.any(MockMiddlewareContext));
    expect(executed).toHaveBeenCalledWith({
      command: 'ping',
      sender: 'user@s.whatsapp.net',
      correlationId: 'c1',
    });
  });

  test('does not emit command:executed when middleware stops processing', async () => {
    const command = { cmd: ['ping'], desc: 'Ping', run: jest.fn() };
    const { router, commandRegistry, middlewarePipeline } = setupRouter();
    commandRegistry.get.mockResolvedValue(command);
    middlewarePipeline.execute.mockImplementation(async (context) => {
      context.stopped = true;
    });
    const executed = jest.fn();
    router.on('command:executed', executed);

    await router.processCommand({ sonic: {}, msg: makeMessage(), correlationId: 'c1' });

    expect(executed).not.toHaveBeenCalled();
  });

  test('logs and reports command execution errors', async () => {
    const command = { cmd: ['ping'], desc: 'Ping', run: jest.fn() };
    const { router, commandRegistry, middlewarePipeline, logger } = setupRouter();
    commandRegistry.get.mockResolvedValue(command);
    middlewarePipeline.execute.mockRejectedValue(new Error('execution failed'));
    const commandError = jest.fn();
    router.on('command:error', commandError);
    const socket = {};
    const message = makeMessage();

    await router.processCommand({ sonic: socket, msg: message, correlationId: 'c1' });

    expect(logger.error).toHaveBeenCalledWith('Command execution failed [ping]:', {
      error: 'execution failed',
    });
    expect(mockSend.text).toHaveBeenCalledWith(socket, message, '❌ Error: execution failed');
    expect(commandError).toHaveBeenCalledWith(
      expect.objectContaining({
        command: 'ping',
        error: expect.any(Error),
        sender: 'user@s.whatsapp.net',
      }),
    );
  });

  test('extracts direct and nested message text forms', async () => {
    const { router } = setupRouter();
    expect(await router.extractText({ message: { conversation: 'plain' } })).toBe('plain');
    expect(
      await router.extractText({ message: { extendedTextMessage: { text: 'extended' } } }),
    ).toBe('extended');
    expect(await router.extractText({ message: { imageMessage: { caption: 'image' } } })).toBe(
      'image',
    );
    expect(await router.extractText({ message: { videoMessage: { caption: 'video' } } })).toBe(
      'video',
    );

    mockExtractMessageContent.mockReturnValueOnce({ extendedTextMessage: { text: 'nested' } });
    expect(await router.extractText({ message: { protocolMessage: {} } })).toBe('nested');
    mockExtractMessageContent.mockReturnValueOnce({ imageMessage: { caption: 'nested image' } });
    expect(await router.extractText({ message: {} })).toBe('nested image');
    mockExtractMessageContent.mockReturnValueOnce({ videoMessage: { caption: 'nested video' } });
    expect(await router.extractText({ message: {} })).toBe('nested video');
    mockExtractMessageContent.mockReturnValueOnce(undefined);
    expect(await router.extractText({ message: null })).toBe('');
  });

  test('parses quoted command arguments and resolves sender fallbacks', () => {
    const { router } = setupRouter();
    expect(router.getPrefix()).toBe('.');
    expect(router.parseCommand('.pay "user name" \'25 coins\' tail')).toEqual([
      'pay',
      'user name',
      '25 coins',
      'tail',
    ]);
    mockGetSender.mockReturnValue(null);
    expect(router.resolveSender(makeMessage(), {})).toBe('user@s.whatsapp.net');
    expect(
      router.resolveSender(
        makeMessage({ key: { remoteJid: 'chat@g.us', participant: 'participant' } }),
      ),
    ).toBe('participant');
    expect(router.resolveSender(makeMessage({ key: { remoteJid: 42, participant: 9 } }))).toBe('');
  });

  test('forwards every command helper to the send utilities', async () => {
    const { router } = setupRouter();
    const socket = { id: 'socket' };
    const message = makeMessage();
    const helpers = router.createHelpers(socket, message);
    await helpers.text('text');
    await helpers.mention('mentions', ['u1']);
    await helpers.contact('name', ['+123']);
    await helpers.react('👍');
    await helpers.edit({ id: 'key' }, 'edited');
    await helpers.image('source', 'caption', 'image/png', ['u1']);
    await helpers.sticker(Buffer.from('sticker'));
    await helpers.voice(Buffer.from('voice'), new Uint8Array([1]), 2);
    expect(mockSend.text).toHaveBeenCalledWith(socket, message, 'text');
    expect(mockSend.mention).toHaveBeenCalledWith(socket, message, 'mentions', ['u1']);
    expect(mockSend.contact).toHaveBeenCalledWith(socket, message, 'name', ['+123']);
    expect(mockSend.react).toHaveBeenCalledWith(socket, message, '👍', undefined);
    expect(mockSend.edit).toHaveBeenCalledWith(socket, message, { id: 'key' }, 'edited');
    expect(mockSend.image).toHaveBeenCalledWith(socket, message, 'source', 'caption', 'image/png', [
      'u1',
    ]);
    expect(mockSend.sticker).toHaveBeenCalledWith(socket, message, expect.any(Buffer));
    expect(mockSend.voice).toHaveBeenCalledWith(
      socket,
      message,
      expect.any(Buffer),
      new Uint8Array([1]),
      2,
    );
    expect(helpers.sonic).toBe(socket);
    expect(helpers.msg).toBe(message);
  });

  test('handles errors with and without a logger and counts registered command maps', () => {
    const { router, logger, commandRegistry } = setupRouter();
    commandRegistry.commands.set('ping', {});
    const errorEvent = jest.fn();
    router.on('router:error', errorEvent);
    router.handleError(new Error('bad route'), { correlationId: 'c1', msg: makeMessage() });
    expect(logger.error).toHaveBeenCalledWith(
      'Message routing error:',
      expect.objectContaining({ error: 'bad route', correlationId: 'c1', messageId: 'm1' }),
    );
    expect(errorEvent).toHaveBeenCalledTimes(1);
    expect(router.getStats()).toEqual({
      middlewareCount: 0,
      registeredCommands: 1,
      uptime: expect.any(Number),
    });

    router.logger = null;
    router.handleError(new Error('silent route'), { correlationId: 'c2', msg: makeMessage() });
    expect(errorEvent).toHaveBeenCalledTimes(2);
  });

  test('registers middleware and sends primitive and Error failures', async () => {
    const { router } = setupRouter();
    const middleware = jest.fn();

    expect(router.use(middleware)).toBe(router);
    expect(router.middlewares).toContain(middleware);

    await router.sendError({}, {}, 'plain failure');
    await router.sendError({}, {}, new Error('error failure'));

    expect(mockSend.text).toHaveBeenNthCalledWith(1, {}, {}, '❌ Error: plain failure');
    expect(mockSend.text).toHaveBeenNthCalledWith(2, {}, {}, '❌ Error: error failure');
  });

  test('processes without correlation support and covers quoted-empty and sender fallbacks', async () => {
    const logger = makeLogger(false);
    const { router } = setupRouter({ logger });

    await router.processMessage({ id: 'socket' }, makeMessage());

    expect(await router.parseCommand('.ping ""')).toEqual(['ping', '']);
    mockGetSender.mockReturnValue('');
    expect(
      router.resolveSender(makeMessage({ key: { remoteJid: 'chat@g.us', participant: '' } })),
    ).toBe('chat@g.us');
  });

  test('throws a clear error for missing required dependencies', async () => {
    const { router } = setupRouter({ cooldownManager: null });
    await expect(router.initialize()).rejects.toThrow(
      "Message router dependency 'cooldownManager' is not initialized",
    );
  });

  test('resolves the registered message router singleton', () => {
    const registered = mockContainer.resolve('messageRouter');
    expect(registered).toBeInstanceOf(MessageRouter);
  });
});
