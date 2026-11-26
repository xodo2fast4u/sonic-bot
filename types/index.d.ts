export interface SonicConfig {
  prefix: string;
  ownerNumber: string;
  botName: string;
  version: string;
  authDir: string;
  environment: 'development' | 'production' | 'test';
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace';
  constants: CONSTANTS;
}

export interface CONSTANTS {
  DB_CONNECTION_TIMEOUT: number;
  DB_MAX_CONNECTIONS: number;
  DB_QUERY_TIMEOUT: number;

  COOLDOWN_GLOBAL_DURATION: number;
  COOLDOWN_WARN_THRESHOLD: number;
  COOLDOWN_IGNORE_THRESHOLD: number;

  DAILY_COOLDOWN: number;
  WORK_COOLDOWN: number;
  BEG_COOLDOWN: number;

  JOB_MIN_PAYOUT: number;
  JOB_MAX_PAYOUT: number;

  MAX_MESSAGE_LENGTH: number;
  MAX_MENTIONS: number;

  CACHE_TTL_USER: number;
  CACHE_TTL_COMMANDS: number;
  CACHE_TTL_PERMISSIONS: number;

  MAX_CONCURRENT_COMMANDS: number;
  COMMAND_TIMEOUT: number;

  RATE_LIMIT_WINDOW: number;
  RATE_LIMIT_MAX_REQUESTS: number;
}

export interface SonicErrorContext {
  remainingTime?: number;
  required?: number;
  available?: number;
  originalError?: unknown;
  command?: string | null;
  user?: string | null;
  requiredPermission?: string | null;
  userId?: string | null;
  key?: string | null;
  resource?: string | null;
  reason?: string;
  query?: unknown;
  params?: unknown[];
  field?: string;
  value?: unknown;
  [key: string]: unknown;
}

export interface SearchCommandOptions {
  includeCategory?: boolean;
  includeDescription?: boolean;
  limit?: number;
}

export interface EmojiMap {
  sonic: string;
  speed: string;
  bolt: string;
  star: string;
  ring: string;
  check: string;
  cross: string;
  warn: string;
  info: string;
  menu: string;
  group: string;
  admin: string;
  user: string;
  time: string;
  ping: string;
  rocket: string;
  tool: string;
  coin: string;
}

export interface SonicErrorData {
  name: string;
  message: string;
  code: string;
  context: Record<string, unknown>;
  correlationId: string;
  timestamp: string;
  severity: 'fatal' | 'error' | 'warn' | 'info';
  stack?: string;
}

export interface ValidationError {
  field: string;
  value: unknown;
  reason: string;
}

export interface User {
  id: string;
  balance: number;
  bank: number;
  totalEarned: number;
  createdAt: number;
  totalWealth: number;
}

export interface InventoryItem {
  userId: string;
  itemName: string;
  quantity: number;
}

export interface Transaction {
  id?: number;
  fromId?: string;
  toId?: string;
  amount: number;
  type: string;
  timestamp: number;
}

export interface QueryOptions {
  where?: Record<string, unknown>;
  orderBy?: string;
  limit?: number;
  offset?: number;
}

export interface PaginationOptions {
  page?: number;
  limit?: number;
  offset?: number;
}

export interface Command {
  cmd: string[];
  desc: string;
  run: (helpers: CommandHelpers, args: string[]) => Promise<void>;
  debug?: boolean;
  category?: string;
  ownerOnly?: boolean;
  adminOnly?: boolean;
  cooldown?: number;
  fileName?: string;
  loadedAt?: number;
}

export interface CommandHelpers {
  text: (message: string) => Promise<void>;
  mention: (text: string, mentions: string[]) => Promise<void>;
  contact: (displayName: string, phoneNumbers: string[]) => Promise<void>;
  react: (emoji: string, key?: import('baileys').WAMessageKey) => Promise<void>;
  edit: (key: import('baileys').WAMessageKey, text: string, mentions?: string[]) => Promise<void>;
  image: (
    source: string | Buffer,
    caption?: string,
    mimetype?: string,
    mentions?: string[],
  ) => Promise<void>;
  sticker: (sticker: Buffer) => Promise<void>;
  voice: (audio: Buffer, waveform: Uint8Array, seconds: number) => Promise<void>;
  sonic: WhatsAppSocket;
  msg: WhatsAppMessage;
}

export interface CommandMetadata {
  category: string;
  fileName: string;
  loaded: boolean;
  loadTime: number;
  accessCount: number;
  lastAccessed: number | null;
  commandCount: number;
}

export interface MiddlewareContext {
  helpers: CommandHelpers;
  args: string[];
  command: Command;
  user: string;
  message: WhatsAppMessage;
  correlationId: string;
  startTime: number;
  data: Map<string, unknown>;
  stopped: boolean;
  result: unknown;
}

export type MiddlewareFunction = (context: MiddlewareContext) => Promise<void>;

export interface CacheEntry {
  key: string;
  value: unknown;
  createdAt: number;
  ttl: number | null;
  accessCount: number;
  lastAccessed: number;
}

export interface CacheStats {
  size: number;
  maxSize: number;
  hitRate: number;
  hits: number;
  misses: number;
  sets: number;
  deletes: number;
  evictions: number;
  expirations: number;
  memoryUsage: {
    estimatedBytes: number;
    estimatedMB: number;
  };
}

export interface CacheOptions {
  maxSize?: number;
  cleanupInterval?: number;
  defaultTTL?: number;
}

export interface UserSession {
  userId: string;
  createdAt: number;
  lastAccessed: number;
  accessCount: number;
  permissions: Set<string>;
  metadata: Map<string, unknown>;
  groupMemberships: Set<string>;
  adminGroups: Set<string>;
}

export interface SessionStats {
  totalSessions: number;
  activeSessions: number;
  expiredSessions: number;
  totalAccessCount: number;
  uniquePermissions: string[];
  totalGroupMemberships: number;
}

export interface CooldownEntry {
  userId: string;
  command: string;
  duration: number;
  startTime: number;
  endTime: number;
  usageCount: number;
  lastUsed: number;
}

export interface CooldownResult {
  allowed: boolean;
  remaining: number;
  action: 'warn' | 'react' | 'ignore' | 'none';
}

export interface JIDUtils {
  decode: (rawJid: string) => unknown;
  encode: (user: string, server: string, device?: string, agent?: string) => string;
  toUser: (num: string) => string;
  fromUser: (jidStr: string) => string;
  isGroup: (jidStr: string) => boolean;
  isPN: (jidStr: string) => boolean;
  isLID: (jidStr: string) => boolean;
  isNewsletter: (jidStr: string) => boolean;
  isStatus: (jidStr: string) => boolean;
  isBot: (jidStr: string) => boolean;
  isMetaAI: (jidStr: string) => boolean;
  getSender: (msg: WhatsAppMessage) => string;
  getParticipantNumber: (participant: unknown) => string;
  normalize: (jidStr: string) => string;
}

export interface SendUtils {
  text: (sonic: WhatsAppSocket, msg: WhatsAppMessage, text: string) => Promise<void>;
  mention: (
    sonic: WhatsAppSocket,
    msg: WhatsAppMessage,
    text: string,
    mentions: string[],
  ) => Promise<void>;
  edit: (
    sonic: WhatsAppSocket,
    msg: WhatsAppMessage,
    key: import('baileys').WAMessageKey,
    text: string,
  ) => Promise<void>;
  react: (
    sonic: WhatsAppSocket,
    msg: WhatsAppMessage,
    emoji: string,
    key?: import('baileys').WAMessageKey,
  ) => Promise<void>;
  image: (
    sonic: WhatsAppSocket,
    msg: WhatsAppMessage,
    source: string | Buffer,
    caption?: string,
    mimetype?: string,
  ) => Promise<void>;
  sticker: (sonic: WhatsAppSocket, msg: WhatsAppMessage, sticker: Buffer) => Promise<void>;
  voice: (
    sonic: WhatsAppSocket,
    msg: WhatsAppMessage,
    audio: Buffer,
    waveform: Uint8Array,
    seconds: number,
  ) => Promise<void>;
}

export interface EventData {
  name: string;
  data: unknown;
  timestamp: number;
  correlationId: string;
  source: string;
}

export interface EventFilter {
  [key: string]: unknown;
}

export interface LogData {
  [key: string]: unknown;
  correlationId?: string;
}

export interface PerformanceMetrics {
  commands: Map<string, CommandMetric>;
  database: Map<string, OperationMetric>;
  network: Map<string, OperationMetric>;
  errors: Map<string, number>;
  uptime: number;
}

export interface CommandMetric {
  count: number;
  totalTime: number;
  errors: number;
  avgTime: number;
  errorRate: number;
}

export interface OperationMetric {
  count: number;
  totalTime: number;
  errors: number;
  avgTime: number;
  errorRate: number;
}

export interface HealthCheck {
  status: 'healthy' | 'degraded' | 'unhealthy';
  timestamp: number;
  uptime: number;
  version: string;
  checks: HealthCheckResult[];
}

export interface HealthCheckResult {
  name: string;
  status: 'pass' | 'fail' | 'warn';
  duration?: number;
  message?: string;
  details?: Record<string, unknown>;
}

export interface SystemMetrics {
  timestamp: number;
  uptime: number;
  memory: {
    used: number;
    total: number;
    percentage: number;
  };
  cpu: {
    usage: number;
  };
  database: {
    connections: number;
    queries: number;
    avgResponseTime: number;
  };
  cache: {
    hitRate: number;
    size: number;
    memoryUsage: number;
  };
  commands: {
    total: number;
    successRate: number;
    avgResponseTime: number;
  };
}

export interface Job {
  name: string;
  emoji: string;
  min: number;
  max: number;
  messages: string[];
}

export interface Migration {
  version: string;
  description: string;
  up: string;
  down: string;
  timestamp: string;
}

export interface MigrationStatus {
  currentVersion: string | null;
  totalMigrations: number;
  executedMigrations: number;
  pendingMigrations: number;
  executed: Array<{
    version: string;
    description: string;
    executed_at: number;
  }>;
  pending: Array<{
    version: string;
    description: string;
  }>;
}

export interface ValidationRule {
  type: 'string' | 'number' | 'boolean' | 'array' | 'object';
  required?: boolean;
  minLength?: number;
  maxLength?: number;
  pattern?: RegExp;
  enum?: string[];
  min?: number;
  max?: number;
  default?: unknown;
}

export interface ValidationSchema {
  [key: string]: ValidationRule;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationError[];
  data?: unknown;
}

export interface ServiceHealth {
  name: string;
  status: 'healthy' | 'degraded' | 'unhealthy';
  lastCheck: number;
  responseTime?: number;
  error?: string;
}

export interface ServiceRegistry {
  register: (name: string, service: unknown) => void;
  get: (name: string) => unknown;
  list: () => string[];
  health: () => Promise<ServiceHealth[]>;
}

export interface RateLimitConfig {
  windowMs: number;
  maxRequests: number;
  keyGenerator?: (context: unknown) => string;
  skipSuccessfulRequests?: boolean;
  skipFailedRequests?: boolean;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetTime: number;
  totalHits: number;
}

export interface AuditLog {
  id?: string;
  userId: string;
  action: string;
  resource: string;
  details: Record<string, unknown>;
  timestamp: number;
  ipAddress?: string;
  userAgent?: string;
  success: boolean;
  errorMessage?: string;
}

export interface APIResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
  metadata?: {
    pagination?: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
    };
    timestamp: number;
    version: string;
  };
}

export interface APIRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
  params?: Record<string, string>;
  query?: Record<string, string>;
}

export type Timer = {
  end: (success?: boolean, data?: unknown) => number;
};

export type EventHandler<T = unknown> = (data: T) => void | Promise<void>;

export type AsyncFunction<T = unknown, TArgs extends unknown[] = never[]> = (
  ...args: TArgs
) => Promise<T>;

export type SyncFunction<T = unknown, TArgs extends unknown[] = never[]> = (...args: TArgs) => T;
export type WhatsAppMessage = import('baileys').WAMessage;

export type WhatsAppSocket = import('baileys').WASocket;
