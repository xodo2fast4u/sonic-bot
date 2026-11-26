import { readFileSync } from 'node:fs';

const { engines } = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
);

export function getNodeVersionError(version = process.version) {
  const requirement = /^>=\s*(\d+)\.(\d+)\.(\d+)$/.exec(engines.node);

  if (!requirement) {
    throw new Error(`Unsupported Node.js engine range in package.json: ${engines.node}`);
  }

  const error = `Sonic requires Node.js ${engines.node}; current version is ${version}.`;
  const current = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!current) {
    return error;
  }

  for (let index = 1; index <= 3; index += 1) {
    const currentPart = Number(current[index]);
    const requiredPart = Number(requirement[index]);

    if (currentPart !== requiredPart) {
      return currentPart > requiredPart ? null : error;
    }
  }

  return null;
}
