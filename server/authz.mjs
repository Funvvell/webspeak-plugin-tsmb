import { AppError, assert, cleanSong, clampInt } from './util.mjs';
import { PLATFORMS } from './config.mjs';
import { ACTIONS } from './actions.mjs';

export const RATE_RULES = {
  control: { capacity: 10, refillMs: 5000 },
  search: { capacity: 20, refillMs: 10000 },
  read: { capacity: 60, refillMs: 10000 }
};

/** POST /api/bot/:id/start|stop — 连线/断线，与其它 /api/bot 写操作分开放行。 */
export const BOT_POWER_WRITE = /^\/api\/bot\/[^/]+\/(start|stop)$/;

export function isBotPowerWrite(method, pathname) {
  const m = String(method || '').toUpperCase();
  return m === 'POST' && BOT_POWER_WRITE.test(String(pathname || ''));
}

export function createRateLimiter() {
  const buckets = new Map();
  return {
    check(key, rule) {
      const now = Date.now();
      let bucket = buckets.get(key);
      if (!bucket) { bucket = { tokens: rule.capacity, at: now }; buckets.set(key, bucket); }
      bucket.tokens = Math.min(rule.capacity, bucket.tokens + (now - bucket.at) * rule.capacity / rule.refillMs);
      bucket.at = now;
      if (bucket.tokens < 1) return false;
      bucket.tokens -= 1;
      return true;
    },
    close() { buckets.clear(); }
  };
}

export function authorize({ context, room, policy, isRead }) {
  if (isRead) return true;
  if (policy === 'readonly') throw new AppError('READONLY', 403, '当前为只读模式');
  if (policy === 'host') {
    assert(room.hostId, 'POLICY_DENIED', 403, '主持人尚未确定');
    assert(room.hostId === context.self.id, 'POLICY_DENIED', 403, '仅主持人可以操作');
  }
  return true;
}

/** 连线/断线（powerPolicy）与点歌（controlPolicy）分开判断。 */
export function authorizePower({ context, room, policy }) {
  if (policy === 'readonly') throw new AppError('READONLY', 403, '当前禁止连线/断线操作');
  if (policy === 'host') {
    assert(room.hostId, 'POLICY_DENIED', 403, '主持人尚未确定');
    assert(room.hostId === context.self.id, 'POLICY_DENIED', 403, '仅主持人可以连线/断线');
  }
  return true;
}

/** 是否应在伪会话里附带 bot.manage（供 WebUI 显示设置页机器人区）。不抛错。 */
export function canGrantBotManage({ context, room, policy }) {
  if (!context?.self?.id) return false;
  if (policy === 'readonly') return false;
  if (policy === 'everyone') return true;
  if (policy === 'host') return !!room?.hostId && room.hostId === context.self.id;
  return false;
}

function validateValue(value, rule, key) {
  switch (rule.type) {
    case 'string':
      assert(typeof value === 'string' && value.length > 0 && value.length <= (rule.max || 200), 'INVALID_ARGUMENT', 400, key);
      return value;
    case 'platform':
      assert(typeof value === 'string' && PLATFORMS.includes(value), 'INVALID_ARGUMENT', 400, key);
      return value;
    case 'int': {
      const n = Number(value);
      assert(Number.isInteger(n) && n >= rule.min && n <= rule.max, 'INVALID_ARGUMENT', 400, key);
      return n;
    }
    case 'number': {
      const n = Number(value);
      assert(Number.isFinite(n) && n >= (rule.min ?? 0) && n <= (rule.max ?? 1e9), 'INVALID_ARGUMENT', 400, key);
      return n;
    }
    case 'enum':
      assert(rule.values.includes(value), 'INVALID_ARGUMENT', 400, key);
      return value;
    case 'song': {
      assert(value && typeof value === 'object' && !Array.isArray(value), 'INVALID_ARGUMENT', 400, key);
      const song = cleanSong(value);
      assert(song, 'INVALID_ARGUMENT', 400, key);
      return song;
    }
    default:
      return value;
  }
}

export function validateAction(action, body = {}, cfg) {
  const def = ACTIONS[action];
  assert(def, 'INVALID_ARGUMENT', 400, '未知操作: ' + String(action).slice(0, 40));
  const out = {};
  for (const [key, rule] of Object.entries(def.schema)) {
    const value = body?.[key];
    if (value === undefined || value === null || value === '') {
      assert(!rule.required, 'INVALID_ARGUMENT', 400, key + ' required');
      continue;
    }
    out[key] = validateValue(value, rule, key);
  }
  return out;
}

export function validateSearch(params, cfg) {
  const q = String(params.get('q') || '').trim();
  assert(q && q.length <= 200, 'INVALID_ARGUMENT', 400, 'q');
  const platform = String(params.get('platform') || '');
  if (platform) assert(PLATFORMS.includes(platform), 'INVALID_ARGUMENT', 400, 'platform');
  const limit = clampInt(params.get('limit') ?? cfg.searchLimit, 1, cfg.searchMaxLimit, cfg.searchLimit);
  const offset = clampInt(params.get('offset') ?? 0, 0, cfg.searchOffsetMax, 0);
  return { q, ...(platform ? { platform } : {}), limit, offset };
}
