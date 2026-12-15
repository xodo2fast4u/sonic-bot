import { promises as fs } from 'fs';
import { join } from 'path';
import { URLSearchParams } from 'url';

const HOME = 'https://y2mate.gs/';
const DEFAULT_DOMAIN = new URL(HOME).hostname;
const DEFAULT_ORIGIN = new URL(HOME).origin;
const API_BASE_URL = 'https://eta.etacloud.org/api/v1';
const FORMAT = 'mp3';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';

/**
 * @typedef {{ key?: string }} AuthorizationResponse
 * @typedef {{ convertURL?: string }} InitializationResponse
 * @typedef {{ response: ConversionResponse, followedRedirect: boolean }} ConvertedResponse
 * @typedef {{
 *   redirect?: string | number,
 *   redirectURL?: string,
 *   progressURL?: string,
 *   progress?: string | number,
 *   title?: string,
 *   downloadURL?: string
 * }} ConversionResponse
 */

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * @param {Record<string, unknown>} response
 * @returns {ConversionResponse}
 */
function toConversionResponse(response) {
  return {
    ...(typeof response['redirect'] === 'string' || typeof response['redirect'] === 'number'
      ? { redirect: response['redirect'] }
      : {}),
    ...(typeof response['redirectURL'] === 'string'
      ? { redirectURL: response['redirectURL'] }
      : {}),
    ...(typeof response['progressURL'] === 'string'
      ? { progressURL: response['progressURL'] }
      : {}),
    ...(typeof response['progress'] === 'string' || typeof response['progress'] === 'number'
      ? { progress: response['progress'] }
      : {}),
    ...(typeof response['title'] === 'string' ? { title: response['title'] } : {}),
    ...(typeof response['downloadURL'] === 'string'
      ? { downloadURL: response['downloadURL'] }
      : {}),
  };
}

function browserHeaders(extra = {}, origin = DEFAULT_ORIGIN) {
  return {
    Accept: '*/*',
    'Accept-Language': 'en-US,en;q=0.6',
    Origin: origin,
    Referer: `${origin}/`,
    'User-Agent': UA,
    'Sec-Fetch-Dest': 'empty',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Site': 'cross-site',
    Priority: 'u=4',
    ...extra,
  };
}

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * @param {string|number|undefined} input
 * @returns {string}
 */
export function normalizeSongQuery(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return '';

  const normalized = raw
    .toLowerCase()
    .replace(/https?:\/\/[^\s]+/gi, ' ')
    .replace(/\s*[-|/]+\s*/g, ' ')
    .replace(/\b(?:by|feat(?:uring)?|ft|official|audio|lyric(?:s)?|video|music|track)\b/gi, ' ')
    .replace(/[\u2013\u2014]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return normalized;
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
export function isVideoId(value) {
  return typeof value === 'string' && value.length === 11 && /^[A-Za-z0-9_-]+$/.test(value);
}

/**
 * @param {string|number|undefined} input
 * @returns {string}
 */
export function extractVideoId(input) {
  const raw = String(input ?? '').trim();

  if (isVideoId(raw)) {
    return raw;
  }

  let value = raw;

  if (!/^[A-Za-z][A-Za-z0-9+.:]*:/.test(value)) {
    value = `https://${value}`;
  }

  let url;

  try {
    url = new URL(value);
  } catch {
    throw new Error('Invalid YouTube URL');
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  let id = '';

  if (host === 'youtu.be') {
    id = url.pathname.split('/').filter(Boolean)[0] || '';
  } else if (
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'music.youtube.com' ||
    host === 'gaming.youtube.com' ||
    host === 'youtube-nocookie.com'
  ) {
    id = url.searchParams.get('v') || '';

    if (!id) {
      const parts = url.pathname.split('/').filter(Boolean);
      const prefixes = new Set(['embed', 'shorts', 'live', 'v']);

      if (parts.length >= 2 && parts[0] && prefixes.has(parts[0])) {
        id = String(parts[1] ?? '');
      }
    }

    if (!id && url.pathname === '/attribution_link') {
      const nested = url.searchParams.get('u');

      if (nested) {
        return extractVideoId(new URL(nested, 'https://youtube.com').toString());
      }
    }
  }

  if (!isVideoId(id)) {
    throw new Error('Could not extract an 11 character YouTube video ID');
  }

  return id;
}

/**
 * @param {string} candidate
 * @returns {boolean}
 */
function isLikelyFalsePositiveVideoId(candidate) {
  return candidate === 'GUIDED_HELP' || candidate === 'SERVICE_TRACKING' || candidate === 'context';
}

/**
 * @param {unknown} value
 * @returns {string|null}
 */
function findFirstVideoId(value) {
  if (value === null || value === undefined) {
    return null;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findFirstVideoId(item);
      if (found) return found;
    }
    return null;
  }

  if (!isRecord(value)) {
    return null;
  }

  const resultShapeKeys = new Set([
    'title',
    'thumbnail',
    'lengthText',
    'viewCountText',
    'shortBylineText',
    'channelThumbnail',
    'videoId',
  ]);

  const rendererKeys = new Set([
    'videoRenderer',
    'compactVideoRenderer',
    'shortVideoRenderer',
    'reelItemRenderer',
    'richItemRenderer',
  ]);

  for (const key of rendererKeys) {
    const nested = value[key];
    if (nested && typeof nested === 'object') {
      const found = findFirstVideoId(nested);
      if (found) return found;
    }
  }

  const directVideoId = value['videoId'];
  const hasResultShape = Object.keys(value).some((key) => resultShapeKeys.has(key));

  if (
    typeof directVideoId === 'string' &&
    isVideoId(directVideoId) &&
    !isLikelyFalsePositiveVideoId(directVideoId) &&
    hasResultShape
  ) {
    return directVideoId;
  }

  for (const nested of Object.values(value)) {
    if (nested && typeof nested === 'object') {
      const found = findFirstVideoId(nested);
      if (found) return found;
    }
  }

  return null;
}

/**
 * @param {string|number|undefined} query
 * @returns {Promise<string>}
 */
export async function searchYoutubeVideoId(query) {
  const normalized = normalizeSongQuery(query);
  if (!normalized) {
    throw new Error('No search query provided');
  }

  const candidates = new Set([normalized]);
  const words = normalized.split(/\s+/).filter(Boolean);
  if (words.length > 1) {
    candidates.add(words.slice(0, Math.max(2, Math.ceil(words.length / 2))).join(' '));
    candidates.add(words.filter((word) => !['by'].includes(word)).join(' '));
  }

  const trialQueries = [...candidates];

  for (const candidate of trialQueries) {
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(candidate)}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: browserHeaders({
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      }),
      redirect: 'follow',
    });

    if (!response.ok) {
      continue;
    }

    const html = await response.text();
    const htmlMatch = html.match(/"videoId":"([A-Za-z0-9_-]{11})"/);
    if (htmlMatch) {
      const candidateId = String(htmlMatch[1] ?? '');
      if (!isLikelyFalsePositiveVideoId(candidateId)) {
        return candidateId;
      }
    }

    const apiKeyMatch = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/);
    const clientVersionMatch = html.match(/"INNERTUBE_CONTEXT_CLIENT_VERSION":"([^"]+)"/);

    if (!apiKeyMatch || !clientVersionMatch) {
      continue;
    }

    const apiKey = apiKeyMatch[1];
    const clientVersion = clientVersionMatch[1];

    if (!apiKey || !clientVersion) {
      continue;
    }

    const apiUrl = `https://www.youtube.com/youtubei/v1/search?key=${encodeURIComponent(apiKey)}`;
    const searchResponse = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': UA,
        'X-Youtube-Client-Name': '1',
        'X-Youtube-Client-Version': clientVersion,
        Origin: 'https://www.youtube.com',
        Referer: `https://www.youtube.com/results?search_query=${encodeURIComponent(candidate)}`,
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'WEB',
            clientVersion,
            hl: 'en',
            gl: 'US',
            utcOffsetMinutes: 0,
          },
        },
        query: candidate,
        params: 'EgIQAQ%3D%3D',
      }),
    });

    if (!searchResponse.ok) {
      continue;
    }

    const result = await searchResponse.json();
    const jsonMatch = findFirstVideoId(result);

    if (jsonMatch) {
      return jsonMatch;
    }
  }

  throw new Error(`Could not find a YouTube result for: ${normalized}`);
}

/**
 * @param {string|number|undefined} input
 * @param {{ allowSearch?: boolean }} [options]
 * @returns {Promise<string>}
 */
export async function resolveVideoId(input, options = {}) {
  const { allowSearch = true } = options;
  const raw = String(input ?? '').trim();

  if (!raw) {
    throw new Error('No YouTube URL or search query provided');
  }

  if (isVideoId(raw)) {
    return raw;
  }

  try {
    return extractVideoId(raw);
  } catch (error) {
    if (!allowSearch) {
      throw error;
    }
  }

  const normalized = normalizeSongQuery(raw);
  if (!normalized) {
    throw new Error('No valid song details could be extracted from the message');
  }

  return searchYoutubeVideoId(normalized);
}

/**
 * @param {string} url
 * @param {Record<string, string>} [headers]
 * @returns {Promise<Record<string, unknown>>}
 */
async function getJson(url, headers = {}, origin = DEFAULT_ORIGIN) {
  const response = await fetch(url, {
    method: 'GET',
    headers: browserHeaders(headers, origin),
    redirect: 'follow',
  });

  const text = await response.text();

  /** @type {unknown} */
  let body;

  try {
    body = JSON.parse(text);
  } catch {
    const endpoint = new URL(url);
    throw new Error(
      `Expected JSON from ${endpoint.origin}${endpoint.pathname}, received HTTP ${response.status}: ${text.slice(0, 500)}`,
    );
  }

  if (!isRecord(body)) {
    const endpoint = new URL(url);
    throw new Error(`Expected a JSON object from ${endpoint.origin}${endpoint.pathname}`);
  }

  if (!response.ok) {
    const endpoint = new URL(url);
    throw new Error(
      `HTTP ${response.status} from ${endpoint.origin}${endpoint.pathname}: ${JSON.stringify(body)}`,
    );
  }

  const errorCode = body['error'] ?? body['err'] ?? 0;
  if (Number(errorCode) > 0) {
    throw new Error(`API error ${errorCode}: ${JSON.stringify(body)}`);
  }

  return body;
}

async function fetchCurrentApiKeyAndOrigin() {
  const response = await fetch(HOME, {
    method: 'GET',
    headers: browserHeaders({
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Dest': 'document',
    }),
    redirect: 'follow',
  });

  if (!response.ok) {
    throw new Error(`Could not load converter page: HTTP ${response.status}`);
  }

  const html = await response.text();
  const wrappedMatch = html.match(
    /\b(?:var|let|const)\s+apiKey\s*=\s*decodeKey\(\s*(['"])([^'"]+)\1\s*\)/,
  );
  const inlineMatch = html.match(
    /\b(?:var|let|const)\s+apiKey\s*=\s*atob\(\s*(['"])([^'"]+)\1\s*\.split/,
  );
  const encodedKey = wrappedMatch?.[2] || inlineMatch?.[2];

  if (!encodedKey) {
    throw new Error('Could not find the converter API key in the landing page');
  }

  const apiKey = Buffer.from([...encodedKey].reverse().join(''), 'base64').toString('utf8');
  if (!apiKey.trim()) {
    throw new Error('The converter landing page contained an invalid API key');
  }

  const finalUrl = new URL(response.url || HOME);
  if (finalUrl.protocol !== 'https:') {
    throw new Error('The converter landing page did not resolve to HTTPS');
  }

  return { apiKey, origin: finalUrl.origin, hostname: finalUrl.hostname };
}

export async function fetchCurrentApiKey() {
  const { apiKey } = await fetchCurrentApiKeyAndOrigin();
  return apiKey;
}

/**
 * @param {string} path
 * @param {Record<string, string>} [headers]
 * @param {Record<string, string | number | boolean>} [query]
 * @param {string} [origin]
 * @returns {Promise<Record<string, unknown>>}
 */
async function getJsonFromApi(path, headers = {}, query = {}, origin = DEFAULT_ORIGIN) {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(query)) {
    params.set(key, String(value));
  }

  const url = new URL(`${API_BASE_URL}${path}`);
  url.search = params.toString();
  return getJson(url.toString(), headers, origin);
}

/**
 * @param {string} [apiKey]
 * @param {string} [origin]
 * @returns {Promise<AuthorizationResponse>}
 */
export async function authorize(apiKey, origin = DEFAULT_ORIGIN) {
  const resolvedKey =
    typeof apiKey === 'string' && apiKey.trim() ? apiKey : await fetchCurrentApiKey();

  if (!resolvedKey || typeof resolvedKey !== 'string') {
    throw new Error('No valid YouTube API key available');
  }

  const response = await getJsonFromApi(
    '/auth',
    {},
    {
      api_key: resolvedKey,
      _: Date.now(),
    },
    origin,
  );

  return {
    ...(typeof response['key'] === 'string' ? { key: response['key'] } : {}),
  };
}

/**
 * @param {string} key
 * @param {string} [origin]
 * @returns {Promise<InitializationResponse>}
 */
async function initialize(key, origin = DEFAULT_ORIGIN) {
  const response = await getJsonFromApi(
    '/init',
    {
      Authorization: `Bearer ${key}`,
    },
    {
      _: Date.now(),
    },
    origin,
  );

  return {
    ...(typeof response['convertURL'] === 'string' ? { convertURL: response['convertURL'] } : {}),
  };
}

/**
 * @param {string} base
 * @param {string} videoId
 * @returns {string}
 */
function buildConvertUrl(base, videoId) {
  const url = new URL(base);
  url.searchParams.set('v', videoId);
  url.searchParams.set('f', FORMAT);
  url.searchParams.set('_', String(Date.now()));
  return url.toString();
}

/**
 * @param {string} convertUrl
 * @param {string} videoId
 * @param {string} origin
 * @returns {Promise<ConvertedResponse>}
 */
async function convert(convertUrl, videoId, origin) {
  let current = buildConvertUrl(convertUrl, videoId);
  let followedRedirect = false;

  for (let i = 0; i < 10; i++) {
    const result = toConversionResponse(await getJson(current, {}, origin));

    if (Number(result.redirect) === 1 && typeof result.redirectURL === 'string') {
      current = buildConvertUrl(result.redirectURL, videoId);
      followedRedirect = true;
      continue;
    }

    return { response: result, followedRedirect };
  }

  throw new Error('Conversion redirect limit exceeded');
}

/**
 * @param {ConversionResponse} result
 * @param {boolean} followedRedirect
 * @param {string} origin
 * @returns {Promise<ConversionResponse>}
 */
async function waitForConversion(result, followedRedirect, origin) {
  if (followedRedirect) {
    return result;
  }

  if (!result.progressURL) {
    return result;
  }

  let title = result.title || '';

  for (;;) {
    const url = new URL(result.progressURL);
    url.searchParams.set('_', String(Date.now()));

    const progress = toConversionResponse(await getJson(url.toString(), {}, origin));

    if (progress.title) {
      title = progress.title;
    }

    if (Number(progress.progress) >= 3) {
      return {
        ...result,
        ...progress,
        title: progress.title || title || result.title || '',
        downloadURL: progress.downloadURL || result.downloadURL,
      };
    }

    await sleep(3000);
  }
}

/**
 * @param {ConvertedResponse} conversion
 * @param {string} origin
 * @returns {Promise<ConversionResponse>}
 */
async function finishConversion({ response, followedRedirect }, origin) {
  return waitForConversion(response, followedRedirect, origin);
}

/**
 * @param {string|number|undefined} query
 * @returns {string}
 */
export function fallbackTitleFromQuery(query) {
  const cleaned = normalizeSongQuery(query)
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');

  return cleaned || 'Untitled Song';
}

/**
 * @param {string|undefined} title
 * @param {string|number|undefined} [query]
 * @returns {string}
 */
export function exactFilename(title, query) {
  const sourceTitle = title && String(title).trim() ? String(title) : fallbackTitleFromQuery(query);

  const safeTitle = sourceTitle
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!safeTitle) {
    throw new Error('The exact YouTube title cannot be represented as one Linux filename');
  }

  return `${safeTitle}.mp3`;
}

/**
 * @param {string} downloadURL
 * @param {string} videoId
 * @param {string} title
 * @param {string} [outputDir]
 * @param {string} [origin]
 * @param {string} [hostname]
 * @returns {Promise<{ filename: string, filePath: string }>}
 */
export async function download(
  downloadURL,
  videoId,
  title,
  outputDir = process.cwd(),
  origin = DEFAULT_ORIGIN,
  hostname = DEFAULT_DOMAIN,
) {
  await fs.mkdir(outputDir, { recursive: true });

  const url = new URL(downloadURL);
  url.searchParams.set('v', videoId);
  url.searchParams.set('f', FORMAT);
  url.searchParams.set('r', hostname);

  const response = await fetch(url, {
    method: 'GET',
    headers: browserHeaders(
      {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Dest': 'document',
      },
      origin,
    ),
    redirect: 'follow',
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Download failed with HTTP ${response.status}: ${text.slice(0, 500)}`);
  }

  if (!response.body) {
    throw new Error('Download response has no body');
  }

  const filename = exactFilename(title, videoId);
  const destination = join(outputDir, filename);

  const buffer = Buffer.from(await response.arrayBuffer());
  const firstBytes = buffer.subarray(0, Math.min(buffer.length, 256)).toString('utf8');
  const looksLikeJsonError =
    /^\s*(?:\{|\[)/.test(firstBytes) &&
    /"(?:progress|error|title|message|downloadURL|redirect)"/i.test(firstBytes);

  if (looksLikeJsonError) {
    try {
      const parsed = JSON.parse(firstBytes);
      const message =
        typeof parsed?.message === 'string'
          ? parsed.message
          : typeof parsed?.error === 'string'
            ? parsed.error
            : JSON.stringify(parsed).slice(0, 400);
      throw new Error(`Converter returned an error payload instead of audio: ${message}`);
    } catch (error) {
      if (!(error instanceof SyntaxError)) {
        throw error;
      }
    }
  }

  await fs.writeFile(destination, buffer);

  return { filename, filePath: destination };
}

/**
 * @param {string|number|undefined} input
 * @param {string} [outputDir]
 * @returns {Promise<{ videoId: string, title: string, filename: string, filePath: string, downloadURL: string }>}
 */
export async function downloadSongFromQuery(input, outputDir = process.cwd()) {
  const videoId = await resolveVideoId(input);

  const site = await fetchCurrentApiKeyAndOrigin();
  const auth = await authorize(site.apiKey, site.origin);
  if (!auth.key) {
    throw new Error(`Authorization response did not contain a key: ${JSON.stringify(auth)}`);
  }

  const init = await initialize(auth.key, site.origin);
  if (!init.convertURL) {
    throw new Error(`Initialization response did not contain convertURL: ${JSON.stringify(init)}`);
  }

  const conversion = await convert(init.convertURL, videoId, site.origin);
  const result = await finishConversion(conversion, site.origin);

  if (!result.downloadURL) {
    throw new Error(`Conversion response did not contain downloadURL: ${JSON.stringify(result)}`);
  }

  const resolvedTitle =
    result.title && String(result.title).trim()
      ? String(result.title)
      : fallbackTitleFromQuery(input);

  const downloaded = await download(
    result.downloadURL,
    videoId,
    resolvedTitle,
    outputDir,
    site.origin,
    site.hostname,
  );

  return {
    videoId,
    title: resolvedTitle,
    filename: downloaded.filename,
    filePath: downloaded.filePath,
    downloadURL: result.downloadURL,
  };
}

async function main() {
  const input = process.argv.slice(2).join(' ').trim();

  if (!input) {
    process.stderr.write(`Usage: node ${process.argv[1]} <youtube url or video id or song name>\n`);
    process.exit(1);
  }

  const videoId = await resolveVideoId(input);

  process.stdout.write(`Video ID: ${videoId}\n`);
  process.stdout.write('Fetching current API key\n');

  const site = await fetchCurrentApiKeyAndOrigin();
  process.stdout.write('Authorizing\n');

  const auth = await authorize(site.apiKey, site.origin);

  if (!auth.key) {
    throw new Error(`Authorization response did not contain a key: ${JSON.stringify(auth)}`);
  }

  process.stdout.write('Initializing\n');

  const init = await initialize(auth.key, site.origin);

  if (!init.convertURL) {
    throw new Error(`Initialization response did not contain convertURL: ${JSON.stringify(init)}`);
  }

  process.stdout.write('Converting\n');

  const conversion = await convert(init.convertURL, videoId, site.origin);
  const result = await finishConversion(conversion, site.origin);

  if (!result.downloadURL) {
    throw new Error(`Conversion response did not contain downloadURL: ${JSON.stringify(result)}`);
  }

  if (!result.title) {
    throw new Error(`Conversion completed without a title: ${JSON.stringify(result)}`);
  }

  process.stdout.write(`Title: ${result.title}\n`);
  process.stdout.write('Downloading\n');

  const downloaded = await download(
    result.downloadURL,
    videoId,
    result.title,
    process.cwd(),
    site.origin,
    site.hostname,
  );

  process.stdout.write(`Saved: ${downloaded.filename}\n`);
}

if (process.argv[1] && process.argv[1].endsWith('youtube-to-mp3-converter.js')) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
