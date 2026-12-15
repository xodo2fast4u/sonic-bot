import { jest } from '@jest/globals';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { downloadSongFromQuery } from '../../src/utils/youtube-to-mp3-converter.js';

const jsonResponse = (body) => ({
  ok: true,
  status: 200,
  body: {},
  text: async () => JSON.stringify(body),
});

describe('YouTube to MP3 converter', () => {
  let outputDir;

  beforeEach(async () => {
    outputDir = await mkdtemp(join(tmpdir(), 'sonic-youtube-converter-'));
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await rm(outputDir, { recursive: true, force: true });
  });

  test('uses ETA Cloud auth, follows conversion redirects, and downloads the MP3', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch');
    const encodedKey = Buffer.from('test-api-key').toString('base64').split('').reverse().join('');
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        url: 'https://y2mate.to/',
        text: async () => `<script>var apiKey = decodeKey('${encodedKey}')</script>`,
      })
      .mockResolvedValueOnce(jsonResponse({ err: 0, key: 'bearer-token', geo: '0' }))
      .mockResolvedValueOnce(
        jsonResponse({
          convertURL: 'https://oooooc.etacloud.org/api/v1/convert?sig=initial-signature',
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          error: 0,
          redirect: 1,
          redirectURL: 'https://ocooco.etacloud.org/api/v1/convert?sig=redirect-signature',
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          error: 0,
          progressURL: 'https://ocooco.etacloud.org/api/v1/progress?sig=progress-signature',
          downloadURL: 'https://ocooco.etacloud.org/api/v1/download?sig=download-signature',
          title: 'Test Track',
        }),
      )
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: {},
        arrayBuffer: async () => Uint8Array.from(Buffer.from('mp3 data')).buffer,
      });

    const result = await downloadSongFromQuery('aKQXLbTTkes', outputDir);

    expect(result.filename).toBe('Test Track.mp3');
    expect(await readFile(result.filePath)).toEqual(Buffer.from('mp3 data'));
    expect(fetchMock).toHaveBeenCalledTimes(6);

    const authUrl = new URL(String(fetchMock.mock.calls[1]?.[0]));
    expect(authUrl.origin).toBe('https://eta.etacloud.org');
    expect(authUrl.pathname).toBe('/api/v1/auth');
    expect(authUrl.searchParams.get('api_key')).toBe('test-api-key');
    expect(fetchMock.mock.calls[1]?.[1]?.headers).toMatchObject({
      Origin: 'https://y2mate.to',
      Referer: 'https://y2mate.to/',
    });

    const initOptions = fetchMock.mock.calls[2]?.[1];
    expect(initOptions?.headers).toMatchObject({ Authorization: 'Bearer bearer-token' });

    const redirectUrl = new URL(String(fetchMock.mock.calls[4]?.[0]));
    expect(redirectUrl.searchParams.get('v')).toBe('aKQXLbTTkes');
    expect(redirectUrl.searchParams.get('f')).toBe('mp3');

    const downloadUrl = new URL(String(fetchMock.mock.calls[5]?.[0]));
    expect(downloadUrl.searchParams.get('r')).toBe('y2mate.to');
  });
});
