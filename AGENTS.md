# AGENTS.md | Development Guide for Sonic

Living guide for work in this repository. Keep it aligned with the actual code and
the commands in `package.json`.

## 1. Working Principles

| Principle             | Guidance                                                                                                                                                                                  |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Preserve behavior     | Treat existing command behavior, WhatsApp interactions, persisted data and configuration as contracts. Make the smallest change that satisfies the task.                                  |
| Measure performance   | Prefer bounded work and avoid needless allocations in frequently invoked paths, but do not trade correctness or readability for speculative micro-optimizations.                          |
| Validate inputs       | Treat message content, configuration, database values and external responses as untrusted. Validate at the boundary and use the existing validation helpers where appropriate.            |
| Make failures visible | Propagate or report errors with useful context. Do not silently swallow failures or return success-shaped fallbacks. Never log credentials, auth state or message contents unnecessarily. |
| Follow local patterns | Before introducing a helper, abstraction, dependency or new architecture, inspect the closest existing implementation and tests.                                                          |

## 2. Project Overview

Sonic is a self-hosted WhatsApp bot built with Node.js, JavaScript ES modules and
Baileys. JavaScript is statically checked with TypeScript using JSDoc annotations.
The repository is a single npm project, not a workspace monorepo.

```text
src/
├── index.js           # Startup and Node.js version gate
├── core/              # Socket lifecycle, routing, events, shared runtime
├── config/            # Environment and configuration management
├── commands/          # Command registry, middleware and command categories
├── services/          # Shared application/business logic
├── database/          # SQLite setup, migrations and repositories
├── cache/             # Cache and session state
├── monitoring/        # Health checks and metrics
├── security/          # Audit logging
├── validation/        # Input validation
├── assets/            # Bundled image assets
└── utils/             # Shared utility functions
tests/
├── commands/          # Command tests
├── core/              # Runtime and core tests
├── e2e/               # End-to-end command flows
├── integration/       # Integration tests
├── services/          # Service tests
└── utils/             # Utility tests
types/                 # Shared JSDoc/TypeScript declaration types
```

### Runtime flow

- `src/index.js` checks the supported Node.js version, loads the runtime modules,
  and starts the socket.
- Core runtime initialization wires registered dependencies through the
  application container. The message router parses commands and delegates
  execution through the command registry and middleware pipeline.
- Commands are grouped by category under `src/commands/`. The registry discovers
  category files and lazy-loads command modules.
- Shared business rules belong in services or the relevant persistence layer,
  not duplicated across command handlers.

Keep dependency direction consistent with neighboring code. Avoid adding
cross-layer imports or coupling a general-purpose utility to a specific command.

## 3. Development Commands

Use the scripts defined in `package.json`:

```bash
npm test                 # Jest suite, without coverage collection
npm run test:coverage    # Jest suite with configured coverage thresholds
npm run lint             # ESLint
npm run typecheck        # TypeScript check of JavaScript and declarations
npm run format:check     # Prettier verification
npm run format           # Format files with Prettier
npm start                # Start Sonic using the .env file
```

Run the narrowest relevant tests first, then the broader checks appropriate to
the change. Tests use Jest with Node's experimental VM modules support and test
files are excluded from `typecheck`. The ESLint configuration has both errors
and warnings; resolve errors and review warnings related to your change.

## 4. JavaScript, Types and Formatting

- Use ES modules and include `.js` extensions in relative imports, matching
  Node.js ESM conventions in this project.
- Use `const` by default, `let` when reassignment is needed and avoid `var`.
- Use two spaces, single quotes and trailing commas in multiline structures.
  Let Prettier make the final formatting decisions.
- Prefer descriptive `camelCase` names for values and functions, `PascalCase`
  for classes and `UPPER_SNAKE_CASE` for module-level constants where that
  matches the surrounding code.
- Use JSDoc types for public contracts and non-obvious data shapes. Keep
  declarations in `types/` consistent with their runtime implementation.
- Do not add explicit `any`. Use a concrete type when known; use `unknown` for
  untrusted data and narrow it before use.
- Use the existing aliases from `jsconfig.json` (`@/`, `@/core/`, `@/config/`,
  `@/database/`, `@/commands/`, `@/utils/` and `@/cache/`) where they improve
  clarity and follow nearby usage.
- Avoid comments that merely repeat the code. Document intent or non-obvious
  constraints and keep comments accurate when behavior changes.

## 5. Commands and Middleware

Command modules are dynamically discovered JavaScript files under category
directories. Follow the established command object format and type it with the
shared `Command` definition:

```js
/** @type {import('../../../types/index.js').Command} */
export default {
  cmd: ['example'],
  desc: 'Describe the command',
  run: async ({ text }) => {
    await text('Example response');
  },
};
```

- Keep a command handler focused on parsing its already-routed arguments,
  applying command-specific checks, calling shared logic and responding.
- Reuse existing middleware for common concerns such as permissions, cooldowns,
  and operating modes rather than reimplementing these checks.
- Respect the command's current permissions, aliases, response behavior and
  relevant WhatsApp context. Add or update tests when observable behavior
  changes.
- Keep command category index files and helper modules consistent with the
  current category conventions. The registry excludes `index.js` from discovery
  and skips files that export no valid command objects; modules may also
  default-export an array of command objects (for example,
  `src/commands/tools/voice.js`) or named command exports.

## 6. Persistence, Configuration and Security

- Use the existing database, migration and repository patterns. Schema changes
  must remain compatible with existing user data and should have focused tests.
- Preserve transaction boundaries for related writes, especially economy
  transfers and other operations that update multiple records.
- Read settings through the configuration layer instead of scattering
  environment-variable access. Do not commit `.env`, authentication state,
  database files or other generated/private data.
- Validate user-provided values before database queries or consequential
  WhatsApp actions. Use parameterized database operations; never construct SQL
  by concatenating untrusted input.
- Check authorization before privileged operations and keep permission checks
  close to the action they protect.
- Avoid exposing personal information, secrets, auth material or raw user
  content in logs and error responses. Follow the existing logger and audit
  logger conventions.

## 7. Performance and Reliability

- Optimize high-frequency paths first: message routing, command lookup and
  repeated database/cache access. Use existing caches and bounded data
  structures where they fit the established behavior.
- Avoid repeated filesystem discovery, redundant parsing, unnecessary cloning,
  and unbounded timers/listeners in runtime paths.
- Await asynchronous work and handle expected failure modes at clear
  boundaries. Do not block the event loop with avoidable synchronous I/O.
- Preserve cleanup and lifecycle behavior for sockets, timers, event listeners,
  cache entries and database resources.
- Measure before adding complexity. A benchmark or focused test is preferable
  to assumptions about CPU, memory or latency improvements.

## 8. Testing and Changes

- Put tests under the corresponding `tests/` area and follow the existing Jest
  setup and test naming patterns.
- Cover changed behavior and important edge cases, including permission,
  invalid-input and persistence cases when relevant.
- Prefer focused tests using existing test helpers and mocks. Use integration or
  end-to-end coverage when correctness depends on module boundaries or command
  flow.
- Update directly related documentation when behavior, configuration or
  development instructions change.
- Keep changes scoped. Do not reformat or revert unrelated work in a dirty
  worktree; inspect the diff before editing shared files.

## 9. Before Finishing

1. Review the diff for scope, accidental changes, secrets and generated files.
2. Run focused tests for the changed behavior.
3. Run `npm run typecheck` and `npm run lint` when code changes warrant them.
4. Run `npm run format:check` for formatting or documentation changes.
5. Report checks that could not be run and any remaining limitations accurately.
