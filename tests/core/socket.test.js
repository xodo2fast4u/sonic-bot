import { EventEmitter } from 'node:events';
import { jest } from '@jest/globals';

let phoneAnswer;
let ownerValue;
let socketPlan;
let addedProcessListeners = [];
let processEventHandlers = [];
let createdSockets = [];
let supervisors = [];

const logger = {
  debug: jest.fn(),
  error: jest.fn(),
  fatal: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  trace: jest.fn(),
  child: jest.fn(() => logger),
};
const readlineInterface = {
  question: jest.fn((_prompt, callback) => callback(phoneAnswer)),
  close: jest.fn(),
};
const authStore = {
  state: { creds: { registered: false }, keys: { get: jest.fn() } },
  saveCreds: jest.fn(),
  close: jest.fn(),
};
const mockMakeWASocket = jest.fn();
const fetchLatestBaileysVersion = jest.fn(async () => ({ version: [2, 3000], isLatest: true }));
const makeCacheableSignalKeyStore = jest.fn((keys) => keys);
const ensureRuntimeInitialized = jest.fn();
const handleMessage = jest.fn(async () => undefined);
const handleGroupParticipantsUpdate = jest.fn(async () => undefined);
const useSqliteAuthState = jest.fn(async () => authStore);
const setOwner = jest.fn((owner) => {
  ownerValue = owner;
});
const getOwner = jest.fn(() => ownerValue);
const mockSupervisorOptions = [];

class MockConnectionSupervisor {
  constructor(options) {
    this.options = options;
    this.start = jest.fn(async () => options.connect());
    this.shutdown = jest.fn();
    this.handleDisconnect = jest.fn();
    this.markOpen = jest.fn();
    this.stop = jest.fn();
    supervisors.push(this);
    mockSupervisorOptions.push(options);
  }
}

const createMockSocket = (plan = {}) => {
  let processEvents;
  const ev = {
    process: jest.fn((callback) => {
      processEvents = callback;
      processEventHandlers.push(callback);
    }),
    removeAllListeners: jest.fn(),
  };
  let ws = null;
  if (!plan.noWs) {
    ws = new EventEmitter();
    jest.spyOn(ws, 'removeListener');
    ws.isOpen = plan.isOpen !== false;
    ws.close = jest.fn(() => {
      if (plan.closeThrows) throw new Error('socket already closed');
      if (plan.closeEmits !== false) ws.emit('close');
    });
    if (plan.noOff) ws.off = undefined;
    if (plan.noRemoveListener) ws.removeListener = undefined;
  }
  const socket = {
    authState: {
      creds: { registered: plan.registered === true || authStore.state.creds.registered },
    },
    requestPairingCode: jest.fn(async () => 'PAIR-CODE'),
    ev,
    ws,
    processEvents: (...args) => processEvents(...args),
  };
  createdSockets.push(socket);
  return socket;
};

mockMakeWASocket.mockImplementation((options) => {
  if (socketPlan.exerciseBaileysLogger) {
    options.logger.trace({ event: 'trace' }, 'trace');
    options.logger.debug({ event: 'debug' }, 'debug');
    options.logger.info({ event: 'info' }, 'info');
    options.logger.warn({ event: 'warn' }, 'warn');
    options.logger.error({ event: 'error' }, 'error');
    const child = options.logger.child({ module: 'test' });
    child.trace({ event: 'trace' }, 'trace');
    child.debug({ event: 'debug' }, 'debug');
    child.info({ event: 'info' }, 'info');
    child.warn({ event: 'warn' }, 'warn');
    child.error({ event: 'error' }, 'error');
    child.child({ nested: true }).info('nested child');
  }
  if (socketPlan.exerciseOptionCallbacks) {
    options.shouldSyncHistoryMessage({ syncType: 3 });
    options.shouldSyncHistoryMessage({ syncType: 1 });
    options.shouldIgnoreJid('chat@s.whatsapp.net');
    options.patchMessageBeforeSending({ message: true });
    options.getMessage({ key: 'message' });
  }
  return createMockSocket(socketPlan);
});

jest.unstable_mockModule('baileys', () => ({
  default: mockMakeWASocket,
  fetchLatestBaileysVersion,
  Browsers: { windows: jest.fn(() => ['Windows', 'Chrome', '10']) },
  makeCacheableSignalKeyStore,
}));
jest.unstable_mockModule('readline', () => ({
  default: { createInterface: () => readlineInterface },
}));
jest.unstable_mockModule('../../src/utils/logger.js', () => ({ default: logger }));
jest.unstable_mockModule('../../src/core/handler.js', () => ({
  ensureRuntimeInitialized,
  handleMessage,
}));
jest.unstable_mockModule('../../src/core/connection-supervisor.js', () => ({
  ConnectionSupervisor: MockConnectionSupervisor,
}));
jest.unstable_mockModule('../../src/database/use-sqlite-file-auth-state.js', () => ({
  useSqliteAuthState,
}));
jest.unstable_mockModule('../../src/config/config.js', () => ({
  config: { authDir: 'auth.db', botName: 'sonic', prefix: '!' },
  getOwner,
  setOwner,
}));
jest.unstable_mockModule('../../src/utils/error-message.js', () => ({
  getErrorMessage: (error) => (error instanceof Error ? error.message : String(error)),
}));
jest.unstable_mockModule('../../src/core/group-participants.js', () => ({
  handleGroupParticipantsUpdate,
}));

const importSocket = async () => {
  jest.resetModules();
  const before = {
    SIGINT: new Set(process.listeners('SIGINT')),
    SIGTERM: new Set(process.listeners('SIGTERM')),
  };
  const module = await import('../../src/core/socket.js');
  for (const signal of ['SIGINT', 'SIGTERM']) {
    addedProcessListeners.push(
      ...process
        .listeners(signal)
        .filter((listener) => !before[signal].has(listener))
        .map((listener) => [signal, listener]),
    );
  }
  return module;
};

const removeAddedSignalHandlers = () => {
  for (const [signal, listener] of addedProcessListeners) process.removeListener(signal, listener);
  addedProcessListeners = [];
};

const makeRegisteredAuthState = () => {
  authStore.state.creds.registered = true;
};

describe('socket lifecycle', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    phoneAnswer = '27 800-123-456';
    ownerValue = '';
    socketPlan = {};
    processEventHandlers = [];
    addedProcessListeners = [];
    createdSockets = [];
    supervisors = [];
    mockSupervisorOptions.length = 0;
    authStore.state.creds.registered = false;
    readlineInterface.question.mockImplementation((_prompt, callback) => callback(phoneAnswer));
    useSqliteAuthState.mockResolvedValue(authStore);
    fetchLatestBaileysVersion.mockResolvedValue({ version: [2, 3000], isLatest: true });
    mockMakeWASocket.mockImplementation((options) => {
      if (socketPlan.exerciseBaileysLogger) {
        options.logger.trace({ event: 'trace' }, 'trace');
        options.logger.debug({ event: 'debug' }, 'debug');
        options.logger.info({ event: 'info' }, 'info');
        options.logger.warn({ event: 'warn' }, 'warn');
        options.logger.error({ event: 'error' }, 'error');
        const child = options.logger.child({ module: 'test' });
        child.trace({ event: 'trace' }, 'trace');
        child.debug({ event: 'debug' }, 'debug');
        child.info({ event: 'info' }, 'info');
        child.warn({ event: 'warn' }, 'warn');
        child.error({ event: 'error' }, 'error');
        child.child({ nested: true }).info('nested child');
      }
      if (socketPlan.exerciseOptionCallbacks) {
        options.shouldSyncHistoryMessage({ syncType: 3 });
        options.shouldSyncHistoryMessage({ syncType: 1 });
        options.shouldIgnoreJid('chat@s.whatsapp.net');
        options.patchMessageBeforeSending({ message: true });
        options.getMessage({ key: 'message' });
      }
      return createMockSocket(socketPlan);
    });
  });

  afterEach(() => {
    removeAddedSignalHandlers();
    jest.restoreAllMocks();
  });

  test('pairs, processes all socket events, reconnects, and shuts down cleanly', async () => {
    socketPlan = { exerciseBaileysLogger: true, exerciseOptionCallbacks: true };
    const socketModule = await importSocket();
    const firstSocket = await socketModule.startSocket();

    expect(firstSocket).toBe(createdSockets[0]);
    expect(readlineInterface.question).toHaveBeenCalledWith(
      '📱 Enter phone number (with country code): ',
      expect.any(Function),
    );
    expect(firstSocket.requestPairingCode).toHaveBeenCalledWith('27800123456');
    expect(setOwner).toHaveBeenCalledWith('27800123456');
    expect(mockMakeWASocket).toHaveBeenCalledWith(
      expect.objectContaining({
        connectTimeoutMs: 15000,
        keepAliveIntervalMs: 25000,
        countryCode: 'ZA',
      }),
    );
    expect(mockSupervisorOptions[0].logger.info).toBeInstanceOf(Function);

    const restartError = Object.assign(new Error('restart'), { output: { statusCode: 515 } });
    await firstSocket.processEvents({
      'connection.update': { connection: 'close', lastDisconnect: { error: restartError } },
    });
    expect(supervisors[0].handleDisconnect).toHaveBeenCalledWith(515, restartError);

    await firstSocket.processEvents({
      'connection.update': {
        connection: 'close',
        lastDisconnect: { error: { output: { statusCode: 'bad' } } },
      },
    });
    expect(supervisors[0].handleDisconnect).toHaveBeenLastCalledWith(undefined, {
      output: { statusCode: 'bad' },
    });

    const notifyMessage = { key: { id: 'notify', fromMe: false } };
    const ownMessage = { key: { id: 'own', fromMe: true } };
    handleMessage.mockRejectedValueOnce(new Error('route failed'));
    await firstSocket.processEvents({
      'connection.update': { connection: 'open' },
      'creds.update': { updated: true },
      'lid-mapping.update': { lid: 'lid', pn: 'phone' },
      'messages.upsert': { type: 'notify', messages: [notifyMessage, ownMessage] },
      'group-participants.update': { id: 'group@g.us', action: 'add', participants: [] },
    });
    expect(readlineInterface.close).toHaveBeenCalled();
    expect(supervisors[0].markOpen).toHaveBeenCalled();
    expect(authStore.saveCreds).toHaveBeenCalled();
    expect(handleMessage).toHaveBeenCalledTimes(2);
    expect(handleGroupParticipantsUpdate).toHaveBeenCalledWith(firstSocket, {
      id: 'group@g.us',
      action: 'add',
      participants: [],
    });

    handleMessage.mockClear();
    await firstSocket.processEvents({
      'messages.upsert': {
        type: 'append',
        messages: [{ key: { id: 'skip', fromMe: false } }, ownMessage],
      },
    });
    expect(handleMessage).toHaveBeenCalledTimes(1);
    expect(handleMessage).toHaveBeenCalledWith(firstSocket, ownMessage);

    firstSocket.ws.emit('error', Object.assign(new Error('socket failed'), { code: 'EPIPE' }));
    expect(supervisors[0].handleDisconnect).toHaveBeenLastCalledWith(
      undefined,
      expect.objectContaining({ code: 'EPIPE' }),
    );

    firstSocket.ws.off = undefined;
    firstSocket.ws.close.mockImplementation(() => {
      throw new Error('already closed');
    });
    socketPlan = { registered: true };
    const secondSocket = await socketModule.startSocket();
    expect(secondSocket).toBe(createdSockets[1]);
    expect(firstSocket.ev.removeAllListeners).toHaveBeenCalledTimes(5);
    expect(firstSocket.ws.removeListener).toHaveBeenCalledWith('error', expect.any(Function));
    expect(logger.debug).toHaveBeenCalledWith('Previous socket was already closed', {
      error: 'already closed',
    });

    await socketModule.shutdownSocket();
    expect(supervisors[0].shutdown).toHaveBeenCalled();
    expect(authStore.close).toHaveBeenCalled();
    expect(secondSocket.ev.removeAllListeners).toHaveBeenCalledTimes(5);
    expect(secondSocket.ws.close).toHaveBeenCalled();
  });

  test('reuses the stored auth state and leaves an existing owner unchanged', async () => {
    makeRegisteredAuthState();
    ownerValue = 'existing-owner';
    const socketModule = await importSocket();

    await socketModule.startSocket();

    expect(useSqliteAuthState).toHaveBeenCalledTimes(1);
    expect(readlineInterface.question).not.toHaveBeenCalled();
    expect(setOwner).not.toHaveBeenCalled();
    await socketModule.startSocket();
    expect(useSqliteAuthState).toHaveBeenCalledTimes(1);
    await socketModule.shutdownSocket();
  });

  test('handles missing websocket and closed websocket shutdown paths', async () => {
    makeRegisteredAuthState();
    socketPlan = { noWs: true };
    const socketModule = await importSocket();
    const socket = await socketModule.startSocket();
    await socketModule.shutdownSocket();
    expect(socket.ws).toBeNull();
    expect(socket.ev.removeAllListeners).toHaveBeenCalledTimes(5);

    makeRegisteredAuthState();
    socketPlan = { isOpen: false };
    const closedModule = await importSocket();
    const closedSocket = await closedModule.startSocket();
    await closedModule.shutdownSocket();
    expect(closedSocket.ws.close).toHaveBeenCalledTimes(1);
  });

  test('handles shutdown with no socket and shutdown after an already closed socket', async () => {
    const socketModule = await importSocket();
    await socketModule.shutdownSocket();
    await socketModule.shutdownSocket();
    expect(supervisors[0].shutdown).toHaveBeenCalledTimes(1);
    expect(authStore.close).not.toHaveBeenCalled();
    await expect(socketModule.startSocket()).resolves.toBeUndefined();
  });

  test('does not reconnect from an error event after shutdown starts', async () => {
    makeRegisteredAuthState();
    const socketModule = await importSocket();
    const socket = await socketModule.startSocket();
    const socketErrorListener = socket.ws.listeners('error')[0];
    await socketModule.shutdownSocket();
    supervisors[0].handleDisconnect.mockClear();
    socketErrorListener(new Error('late error'));
    expect(supervisors[0].handleDisconnect).not.toHaveBeenCalled();
  });

  test('handles signal shutdown success and failure', async () => {
    const exit = jest.spyOn(process, 'exit').mockImplementation(() => undefined);
    const socketModule = await importSocket();
    const signalListener = addedProcessListeners.find(([signal]) => signal === 'SIGINT')?.[1];
    expect(signalListener).toBeDefined();
    signalListener();
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    expect(exit).toHaveBeenCalledWith(0);
    expect(logger.info).toHaveBeenCalledWith('Received SIGINT; closing connection cleanly');

    const secondModule = await importSocket();
    readlineInterface.close.mockImplementationOnce(() => {
      throw new Error('readline close failed');
    });
    const termListener = addedProcessListeners
      .filter(([signal]) => signal === 'SIGTERM')
      .at(-1)?.[1];
    expect(termListener).toBeDefined();
    termListener();
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    expect(logger.error).toHaveBeenCalledWith('Failed to close connection cleanly', {
      error: 'readline close failed',
    });
    expect(exit).toHaveBeenLastCalledWith(1);
    await secondModule.shutdownSocket();
  });

  test('covers socket error fallbacks and supervisor callback adapters', async () => {
    const exit = jest.spyOn(process, 'exit').mockImplementation(() => undefined);
    makeRegisteredAuthState();
    const socketModule = await importSocket();
    const socket = await socketModule.startSocket();

    socket.ws.emit('error', new Error('plain socket error'));
    expect(supervisors[0].handleDisconnect).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({ message: 'plain socket error' }),
    );

    mockSupervisorOptions[0].logger.warn('warn data');
    mockSupervisorOptions[0].logger.error('error data');
    mockSupervisorOptions[0].logger.info('info data');

    await mockSupervisorOptions[0].onStop(new Error('stopped'));
    expect(exit).toHaveBeenCalledWith(1);
  });

  test('covers close exceptions for open and closed websocket paths', async () => {
    makeRegisteredAuthState();
    socketPlan = { isOpen: false, closeThrows: true };
    const socketModule = await importSocket();
    const socket = await socketModule.startSocket();

    await socketModule.shutdownSocket();

    expect(socket.ws.close).toHaveBeenCalled();
  });

  test('covers close exceptions for open and closed websocket paths', async () => {
    makeRegisteredAuthState();
    socketPlan = { closeThrows: true };
    const openModule = await importSocket();
    await openModule.startSocket();
    await openModule.shutdownSocket();
  });

  test('pairs without overwriting an existing owner and handles primitive disconnect payloads', async () => {
    ownerValue = 'existing-owner';
    const socketModule = await importSocket();
    const socket = await socketModule.startSocket();

    expect(setOwner).not.toHaveBeenCalled();

    await socket.processEvents({
      'connection.update': { connection: 'open' },
    });
    await socket.processEvents({
      'connection.update': { connection: 'close', lastDisconnect: null },
    });
    await socket.processEvents({
      'connection.update': { connection: 'close', lastDisconnect: { error: null } },
    });
    await socket.processEvents({
      'connection.update': { connection: 'close', lastDisconnect: { error: 'offline' } },
    });
    await socket.processEvents({
      'connection.update': { connection: 'close', lastDisconnect: { error: { output: 'bad' } } },
    });
  });

  test('handles sockets without websocket detach methods', async () => {
    makeRegisteredAuthState();
    socketPlan = { noOff: true, noRemoveListener: true };
    const socketModule = await importSocket();
    const socket = await socketModule.startSocket();

    await socketModule.startSocket();
    await socketModule.shutdownSocket();

    expect(socket.ev.removeAllListeners).toHaveBeenCalledTimes(5);
  });

  test('shows the unset-owner fallback after connection open', async () => {
    makeRegisteredAuthState();
    ownerValue = '';
    const socketModule = await importSocket();
    const socket = await socketModule.startSocket();

    await socket.processEvents({ 'connection.update': { connection: 'open' } });

    expect(logger.info).toHaveBeenCalledWith('Owner: Not set', undefined);
  });
});
