import { getNodeVersionError } from './utils/node-version.js';

const nodeVersionError = getNodeVersionError();

if (nodeVersionError) {
  process.stderr.write(`${nodeVersionError}\n`);
  process.exit(1);
} else {
  const [{ startSocket }, { config }, { default: logger }] = await Promise.all([
    import('./core/socket.js'),
    import('./config/config.js'),
    import('./utils/logger.js'),
  ]);

  logger.info(`SONIC WHATSAPP BOT 🦔`);
  logger.info(`v${config.version}`);
  logger.info(`Prefix: ${config.prefix}`);

  startSocket().catch((err) => {
    logger.fatal('💥 Fatal:', err);
    process.exit(1);
  });
}
