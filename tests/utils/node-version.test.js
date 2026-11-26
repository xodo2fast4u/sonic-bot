import { getNodeVersionError } from '../../src/utils/node-version.js';

describe('Node.js version validation', () => {
  test('allows versions satisfying the package engine range', () => {
    expect(getNodeVersionError('22.17.0')).toBeNull();
    expect(getNodeVersionError('v22.17.0')).toBeNull();
    expect(getNodeVersionError('22.17.1')).toBeNull();
    expect(getNodeVersionError('23.0.0')).toBeNull();
  });

  test('rejects versions below the package engine range with a clear message', () => {
    expect(getNodeVersionError('22.16.0')).toBe(
      'Sonic requires Node.js >=22.17.0; current version is 22.16.0.',
    );
    expect(getNodeVersionError('22.17.0-rc.1')).toBe(
      'Sonic requires Node.js >=22.17.0; current version is 22.17.0-rc.1.',
    );
  });
});
