# Contributing to Sonic Bot

## Coding Standards

This document outlines the coding standards and best practices for the Sonic Bot
project.

## Table of Contents

- [Code Style](#code-style)
- [File Organization](#file-organization)
- [Naming Conventions](#naming-conventions)
- [Documentation](#documentation)
- [Testing](#testing)
- [Git Workflow](#git-workflow)
- [Security](#security)
- [Performance](#performance)

## Code Style

### General Principles

1. **Readability First**: Code should be easy to read and understand
2. **Consistency**: Follow established patterns throughout the codebase
3. **Simplicity**: Favor simple solutions over complex ones
4. **Maintainability**: Write code that's easy to modify and extend

### Formatting

We use automated tools to maintain consistent code:

- **Prettier**: Installed as a development dependency. Use `npm run format` to format files and `npm run format:check` to verify formatting.
- **ESLint**: Run with `npm run lint`. The configuration treats several safety rules as errors and several style or code-quality rules as warnings; unused-variable checking is disabled.
- **TypeScript**: Performs static type checking with `npm run typecheck`

#### Key Practices

- Use 2 spaces for indentation
- Follow the formatting already used in the surrounding file
- Use const by default, let when needed, avoid var
- Use trailing commas in multi-line objects/arrays
- One variable declaration per line where practical

```javascript
/* Good Prettier will normalize this */
const userName = 'Sonic';
const isActive = true;
const config = {
  prefix: '!',
  timeout: 5000,
};

/* Avoid */
var isActive = true; // Use const/let instead
const ub = 1000; // Use descriptive names
```

### Functions

```javascript
/* Good, Arrow functions for callbacks */
const getUser = async (userId) => {
  return await userRepository.findById(userId);
};

/* Good, Function declarations for main functions */
function startBot() {
  console.log('🦔 Starting Sonic Bot...');
}

/* Bad, Function expressions */
const getUser = async function (userId) {
  return await userRepository.findById(userId);
};
```

## File Organization

### Directory Structure

```
src/
├── core/           # Core infrastructure (DI, events, errors)
├── config/         # Configuration management
├── database/       # Database layer and migrations
├── commands/       # Command handlers by category
├── services/       # Business logic services
├── utils/          # Utility functions
├── cache/          # Caching layer
├── monitoring/     # Health checks and metrics
├── security/       # Audit logging
├── validation/     # Input validation
└── assets/         # Bundled media assets

types/             # Shared TypeScript declarations
```

### File Naming

- Follow the naming pattern of the surrounding directory. Both kebab-case files (for example, `user-repository.js`) and compact category filenames (for example, `businesscatalog.js`) are present.
- Use descriptive names that indicate purpose
- Keep files focused on a single responsibility

### Module Structure

The project uses ES modules. Command modules are generally default-exported command objects, though default-exported arrays of command objects (for example, `src/commands/tools/voice.js`) and named command exports are also supported. Service and database modules export the functions or classes used by those commands. Follow the established structure of the closest related module rather than introducing a new pattern.

## Naming Conventions

### Variables and Functions

- **camelCase** for variables and functions
- Use descriptive names that indicate purpose
- Avoid abbreviations unless widely understood

```javascript
/* Good */
const userBalance = 1000;
const isActiveSession = true;
const calculateTotalAmount = () => {};

/* Bad */
const ub = 1000;
const actSess = true;
const calc = () => {};
```

### Classes

- **PascalCase** for class names
- Use descriptive names that represent the concept

```javascript
/* Good */
class UserRepository {}
class CommandRegistry {}
class CacheManager {}

/* Bad */
class userRepo {}
class cmdReg {}
class cache {}
```

### Constants

- **UPPER_SNAKE_CASE** for constants
- Group related constants in objects

```javascript
/* Good */
const COOLDOWN_DURATIONS = {
  GLOBAL: 5000,
  WORK: 3600000,
  DAILY: 86400000,
};

const MAX_MESSAGE_LENGTH = 4096;

/* Bad */
const cooldown = 5000;
const maxLen = 4096;
```

### Private Members

- Use underscore prefix for private members: `_privateMethod`
- Use # for truly private fields (when supported)

```javascript
class UserService {
  constructor() {
    this._cache = new Map();
  }

  _validateUser(user) {
    /* Private validation logic */
  }
}
```

## Documentation

### JSDoc Guidelines

Use JSDoc to document public contracts when parameter, return, or error details are not clear from the code. The project is JavaScript checked by TypeScript (`checkJs`); JSDoc types are also used to express types and connect modules.

```javascript
/**
 * Calculate user's total wealth including bank and cash
 * @param {string} userId - User identifier
 * @param {Object} [options] - Optional configuration
 * @param {boolean} [options.includeBank=true] - Include bank balance
 * @returns {Promise<number>} Total wealth amount
 * @throws {ValidationError} When user ID is invalid
 * @example
 * const wealth = await userService.getTotalWealth('12345');
 * console.log(wealth); // 1500
 */
async getTotalWealth(userId, options = {}) {
  /* Implementation */
}
```

### Comments

- Use comments to explain **why**, not **what**
- Keep comments concise and up-to-date
- Use TODO/FIXME sparingly and create issues instead

```javascript
/*
 * Good, Explains complex business logic
 * Calculate compound interest based on daily rate (APR/365)
 */
const dailyRate = apr / 365;

/*
 * Bad, Obvious explanation
 * Increment counter by 1
 */
counter++;
```

## Testing

### Test Structure

Tests run on ESM with Jest using `node --experimental-vm-modules`.

```javascript
/* Good test structure */
describe('UserService', () => {
  beforeEach(() => {
    /* Setup before each test */
  });

  describe('getUser', () => {
    test('should return user when found', async () => {
      const user = await userService.getUser('123');
      expect(user.id).toBe('123');
    });

    test('should return null when not found', async () => {
      const user = await userService.getUser('999');
      expect(user).toBeNull();
    });
  });
});
```

**Run tests:**

```bash
npm test
```

`npm test` runs the full Jest suite without collecting coverage and exits after
the test process completes. `npm run test:coverage` collects coverage and enforces
the thresholds configured in Jest: 15% branches, 25% functions, 20% lines and
20% statements globally; 100% for each metric in `src/core/`; and 30% for each
metric in `src/database/`.

Jest 30 is configured in `package.json` for ESM testing. Sticker
conversion tests that require `ffmpeg` are skipped when it is not available on
`PATH`.

```bash
npm run lint
npm run test:coverage
```

Run `npm run lint` before submitting changes. Resolve lint errors and review
warnings that are relevant to the change; the configuration intentionally
allows some warnings.

### Test Naming

- Use descriptive test names that explain behavior
- Follow "should [expected behavior]" pattern
- Group related tests in describe blocks

### Coverage Requirements

- Keep the configured thresholds passing: 15% branches, 25% functions, 20% lines and 20% statements globally; 100% for each metric in `src/core/`; and 30% for each metric in `src/database/`.
- Add or update tests for changed behavior, especially public command, service and database behavior.

## Git Workflow

### Branch Naming

- `feature/description` for new features
- `bugfix/description` for bug fixes
- `hotfix/description` for urgent fixes
- `refactor/description` for code improvements

### Commit Messages

Write commits with one coherent intent. Use an imperative subject and explain
the why, not just the what.

**Format:**

```
Imperative verb plus a precise object

Optional body explaining problem, solution and tradeoffs.
```

**Examples:**

```
Add daily reward system to economy commands

Resolve token expiration in session rotation

Update installation instructions in README

Centralize connection pooling in database layer
```

**Scope guidance (optional):**

- `economy`: Economy system (balance, work, rewards, inventory)
- `gambling`: Gambling commands (coinflip, dice, slots, blackjack)
- `group`: Group management (admin, participants, settings)
- `commands`: Command infrastructure and registry
- `database`: Database, repositories, migrations
- `cache`: Caching and session management
- `config`: Configuration and environment
- `docs`: Documentation

Focus on clarity and explaining intent. Scopes help organize history but
are not required.

## Security

### Input Validation

- Always validate user input
- Use whitelist approach for allowed values
- Sanitize data before database operations

```javascript
/* Good, Validate input */
if (!userId || typeof userId !== 'string') {
  throw new ValidationError('userId', userId, 'must be non-empty string');
}

/* Bad, No validation */
const user = await getUser(userId);
```

### Error Handling

- Never expose sensitive information in error messages
- Use specific error types
- Log errors with context but not sensitive data

```javascript
/* Good */
try {
  await processPayment(userId, amount);
} catch (error) {
  logger.error('Payment processing failed', {
    userId: userId,
    amount: amount,
    error: error.message,
    correlationId
  });
  throw new PaymentError('Payment processing failed');
}

/* Bad, Exposes sensitive data */
catch (error) {
  throw new Error(`Failed for ${userId} with card ${creditCard}`);
}
```

### Authentication & Authorization

- Always check permissions before actions
- Use principle of least privilege
- Log all permission changes

## Performance

### Database Operations

- Use transactions for related operations
- Implement proper indexing
- Use connection pooling
- Cache frequently accessed data

```javascript
/* Good, Use synchronous transaction (node:sqlite) and caching */
const transfer = db.transaction(() => {
  updateUserBalance(userId, -amount);
  updateUserBalance(recipientId, amount);
  logTransaction(userId, recipientId, amount);
});

transfer();
await cache.invalidate(`user:${userId}`);

/* Bad, No transaction or caching */
updateUserBalance(userId, -amount);
updateUserBalance(recipientId, amount);
logTransaction(userId, recipientId, amount);
```

### Async Operations

- Use async/await consistently
- Handle promise rejections properly
- Implement timeouts for external calls

```javascript
/* Good */
async function fetchUserData(userId) {
  try {
    const response = await fetch(`/api/users/${userId}`, {
      signal: AbortSignal.timeout(5000),
    });
    return await response.json();
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new TimeoutError('User data fetch timeout');
    }
    throw error;
  }
}

/* Bad, No error handling or timeout */
async function fetchUserData(userId) {
  const response = await fetch(`/api/users/${userId}`);
  return await response.json();
}
```

## Code Review Guidelines

### What to Look For

1. **Functionality**: Does the code work as intended?
2. **Performance**: Are there performance bottlenecks?
3. **Security**: Are there security vulnerabilities?
4. **Maintainability**: Is the code easy to understand and modify?
5. **Testing**: Are there adequate tests?
6. **Documentation**: Is the code properly documented?

### Review Process

1. Create pull request with clear description
2. Request review according to the repository's contribution and hosting policies
3. Address all feedback before merge
4. Ensure all tests pass
5. Update documentation if needed

## Getting Started

1. Fork the repository
2. Clone your fork locally
3. Install dependencies: `npm install`
4. Create a feature branch: `git checkout -b feature/your-feature`
5. Make your changes
6. Run tests: `npm test`
7. Run lint: `npm run lint`
8. Check formatting: `npm run format:check`
9. Type-check: `npm run typecheck`
10. Commit changes with a clear message explaining the intent
11. Push to your fork: `git push origin feature/your-feature`
12. Create pull request

## Tools and Configuration

### Required Tools

- **Node.js**: 22.17+
- **npm**: Latest version
- **Git**: Latest version

### Development Tools

- **ESLint**: Code linting; some rules are errors and others are warnings
- **Prettier**: Formatting tool installed with the project's development dependencies
- **Jest**: Testing framework (runs on ESM with `node --experimental-vm-modules`)
- **TypeScript**: Type checking via `tsc --noEmit -p jsconfig.json`

### Available Scripts

```bash
npm start           # Start the bot
npm test            # Run tests
npm run test:coverage # Run tests with coverage thresholds
npm run lint        # Lint the project
npm run format      # Format all files with Prettier
npm run format:check # Check formatting without making changes
npm run typecheck   # Run TypeScript type checking
```

### IDE Configuration

Recommended extensions for VS Code:

- ESLint extension
- Prettier extension
- GitLens

## Questions?

If you have questions about these guidelines or need clarification on any
aspect, please:

1. Check existing code for similar patterns
2. Ask in team discussions
3. Create an issue for clarification

Remember: These guidelines are meant to improve code quality and
maintainability. Use your judgment and suggest improvements to these standards
as needed.

## TypeScript and JavaScript types

Do not introduce explicit `any` types in TypeScript or JSDoc. Prefer a concrete
domain type when the shape is known. When a value is genuinely untrusted or
dynamic, use `unknown` and validate or narrow it before accessing its members.
Avoid replacing `any` with `unknown` without updating the surrounding code to
perform the required checks.
