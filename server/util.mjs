import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export class AppError extends Error {
  constructor(code, status = 400, message, extra) {
    super(message || code);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    if (extra && typeof extra === 'object') Object.assign(this, extra);
  }
}

export const assert = (value, code = 'INVALID_ARGUMENT', status = 400, message) => {
  if (!value) throw new AppError(code, status, message);
  return value;
};

export function reply(res, value, status = 200, extraHeaders) {
  if (!res || res.writableEnded || res.destroyed) return;
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...(extraHeaders || {})
  });
  res.end(JSON.stringify(value));
}
export const ok = (res, body = {}, status = 200) => reply(res, { ok: true, ...body }, status);

export async function readBody(req, limit = 65536) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) { req.resume(); throw new AppError('PAYLOAD_TOO_LARGE', 413); }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  let parsed;
  try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new AppError('INVALID_JSON', 400); }
  assert(parsed && typeof parsed === 'object' && !Array.isArray(parsed), 'INVALID_JSON', 400);
  return parsed;
}

export function requireWspeak(req) {
  const c = req.webspeak;
  assert(c && c.apiVersion === 2 && typeof c.appId === 'string'
    && typeof c.self?.id === 'string' && typeof c.self?.nickname === 'string'
    && typeof c.scope?.key === 'string', 'NO_CONTEXT', 401);
  return c;
}

export const sha256 = (text) => createHash('sha256').update(String(text)).digest('hex');
export const scopeFile = (scopeKey) => sha256(scopeKey) + '.json';

export function clampInt(value, min, max, def) {
  const n = Number(value);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

export function pick(source, keys) {
  const out = {};
  if (!source || typeof source !== 'object') return out;
  for (const k of keys) if (source[k] !== undefined) out[k] = source[k];
  return out;
}

export function cleanSong(song) {
  if (!song || typeof song !== 'object') return null;
  const id = String(song.id ?? '');
  if (!id) return null;
  const duration = Number(song.duration);
  const out = {
    id: id.slice(0, 200),
    name: String(song.name ?? '').slice(0, 300),
    artist: String(song.artist ?? '').slice(0, 300),
    album: String(song.album ?? '').slice(0, 300),
    duration: Number.isFinite(duration) ? duration : 0,
    coverUrl: typeof song.coverUrl === 'string' ? song.coverUrl.slice(0, 2048) : '',
    platform: typeof song.platform === 'string' ? song.platform.slice(0, 40) : ''
  };
  if (typeof song.vip === 'boolean') out.vip = song.vip;
  if (typeof song.requestedBy === 'string') out.requestedBy = song.requestedBy.slice(0, 120);
  return out;
}

const SECRET_KEY = /(apiKey|authorization|password|secret|token|cookie|baseUrl)/i;
const KEY_PATTERN = /tsm[A-Za-z0-9]*_[A-Za-z0-9_-]{16,}/g;
export function redact(value, depth = 0) {
  if (depth > 6) return '[depth]';
  if (typeof value === 'string') return value.replace(KEY_PATTERN, '[REDACTED]').slice(0, 500);
  if (Array.isArray(value)) return value.map(v => redact(v, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = SECRET_KEY.test(k) ? '[REDACTED]' : redact(v, depth + 1);
    return out;
  }
  return value;
}

export function subscribeEvents(events, handlers) {
  if (!events || typeof events.on !== 'function') return () => {};
  const pairs = [];
  for (const [name, fn] of Object.entries(handlers)) { events.on(name, fn); pairs.push([name, fn]); }
  return () => {
    for (const [name, fn] of pairs) {
      try {
        if (typeof events.off === 'function') events.off(name, fn);
        else if (typeof events.removeListener === 'function') events.removeListener(name, fn);
      } catch { /* ignore */ }
    }
  };
}

function isPublicAddress(ip) {
  if (isIP(ip) === 4) {
    const p = ip.split('.').map(Number);
    if (p[0] === 0 || p[0] === 10 || p[0] === 127 || p[0] >= 224) return false;
    if (p[0] === 169 && p[1] === 254) return false;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return false;
    if (p[0] === 192 && (p[1] === 168 || (p[1] === 0 && p[2] === 0))) return false;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return false;
    if (p[0] === 198 && (p[1] === 18 || p[1] === 19)) return false;
    return true;
  }
  const s = ip.toLowerCase();
  if (s === '::' || s === '::1' || s.startsWith('fc') || s.startsWith('fd')) return false;
  if (/^fe[89ab]/.test(s)) return false;
  if (s.startsWith('::ffff:')) return isPublicAddress(s.slice(7));
  return true;
}

export async function assertPublicUrl(raw, { allowedHosts = [], maxLength = 2048 } = {}) {
  assert(typeof raw === 'string' && raw.length > 0 && raw.length <= maxLength, 'INVALID_ARGUMENT', 400);
  let url;
  try { url = new URL(raw); } catch { throw new AppError('INVALID_ARGUMENT', 400); }
  assert(url.protocol === 'http:' || url.protocol === 'https:', 'INVALID_ARGUMENT', 400);
  assert(!url.username && !url.password, 'INVALID_ARGUMENT', 400);
  assert(!url.port || url.port === '80' || url.port === '443', 'INVALID_ARGUMENT', 400);
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  assert(host.length > 0 && host.length <= 253, 'INVALID_ARGUMENT', 400);
  if (allowedHosts.length) {
    const allowed = allowedHosts.some(h => host === String(h).toLowerCase() || host.endsWith('.' + String(h).toLowerCase()));
    assert(allowed, 'HOST_NOT_ALLOWED', 400);
  }
  let addresses;
  if (isIP(host)) addresses = [host];
  else {
    try { addresses = (await lookup(host, { all: true })).map(x => x.address); }
    catch { throw new AppError('HOST_NOT_ALLOWED', 400); }
  }
  assert(addresses.length > 0, 'HOST_NOT_ALLOWED', 400);
  for (const ip of addresses) assert(isPublicAddress(ip), 'HOST_NOT_ALLOWED', 400);
  return url.href;
}

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function fetchOnce(url, { method, headers, body, timeoutMs, maxBytes, signal }) {
  const ctrl = new AbortController();
  const abort = () => ctrl.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, timeoutMs);
  try {
    const res = await fetch(url, { method, headers, body, redirect: 'manual', signal: ctrl.signal });
    let bytes = 0;
    const chunks = [];
    if (res.body) {
      const reader = res.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new AppError('RESPONSE_TOO_LARGE', 502);
        }
        chunks.push(Buffer.from(value));
      }
    }
    return { status: res.status, headers: res.headers, body: Buffer.concat(chunks), url };
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (signal?.aborted) throw new AppError('ABORTED', 499);
    if (ctrl.signal.aborted) throw new AppError('UPSTREAM_TIMEOUT', 502);
    throw new AppError('UPSTREAM_UNREACHABLE', 502);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export async function fetchWithLimit(url, options = {}) {
  const {
    method = 'GET', headers = {}, body, timeoutMs = 8000, maxBytes = 1048576,
    signal, retries = 0, redirectLimit = 0, validate
  } = options;
  let attempt = 0;
  let hop = 0;
  let current = String(url);
  while (true) {
    if (validate) await validate(current);
    try {
      const res = await fetchOnce(current, { method, headers, body, timeoutMs, maxBytes, signal });
      const location = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && location && hop < redirectLimit) {
        current = new URL(location, current).href;
        hop += 1;
        continue;
      }
      return res;
    } catch (error) {
      const retryable = error instanceof AppError
        && (error.code === 'UPSTREAM_TIMEOUT' || error.code === 'UPSTREAM_UNREACHABLE');
      if (retryable && attempt < retries && !signal?.aborted) {
        attempt += 1;
        await delay(200 * 2 ** (attempt - 1));
        continue;
      }
      throw error;
    }
  }
}
