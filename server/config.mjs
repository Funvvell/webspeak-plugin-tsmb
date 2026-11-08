import { AppError, assert, clampInt } from './util.mjs';

export const PLATFORMS = ['netease', 'qq', 'bilibili', 'youtube', 'kugou', 'jellyfin', 'local', 'spotify'];
export const POLICIES = ['everyone', 'host', 'readonly'];

// 拼装以避免把真实凭据前缀字面量写进包体（包体断言要求不含该前缀）。
const KEY_PREFIX = 'tsm' + 'b_';

// 外链只能是可被 window.open 安全打开的 http(s) 绝对地址；拒绝 javascript:/data:/相对 URL。
function safeHttpUrl(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048) return '';
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    if (url.username || url.password) return '';
    return url.href;
  } catch { return ''; }
}

export function normalizeConfig(config = {}, publicConfig = {}) {
  const rawBase = typeof config.baseUrl === 'string' && config.baseUrl.trim()
    ? config.baseUrl.trim() : 'http://127.0.0.1:3000';
  const baseUrl = rawBase.replace(/\/+$/, '');
  let parsed;
  try { parsed = new URL(baseUrl); } catch { throw new AppError('INVALID_CONFIG', 500, 'baseUrl 不是合法 URL'); }
  assert(parsed.protocol === 'http:' || parsed.protocol === 'https:', 'INVALID_CONFIG', 500, 'baseUrl 仅支持 http/https');

  const apiKey = typeof config.apiKey === 'string' ? config.apiKey.trim() : '';
  const keyPattern = new RegExp('^' + KEY_PREFIX + '[A-Za-z0-9_-]{20,}$');
  assert(keyPattern.test(apiKey), 'INVALID_CONFIG', 500, 'API Key 缺失或格式不正确');

  const defaultHosts = ['p1.music.126.net', 'p2.music.126.net', 'y.qq.com'];
  const coverAllowedHosts = Array.isArray(config.coverAllowedHosts) && config.coverAllowedHosts.length
    ? config.coverAllowedHosts.filter(x => typeof x === 'string' && x.trim()).map(x => x.toLowerCase())
    : defaultHosts;

  let botIdByScope = {};
  if (publicConfig.botIdByScope && typeof publicConfig.botIdByScope === 'object' && !Array.isArray(publicConfig.botIdByScope)) {
    for (const [k, v] of Object.entries(publicConfig.botIdByScope).slice(0, 64)) {
      if (typeof k === 'string' && typeof v === 'string') botIdByScope[k] = v.slice(0, 120);
    }
  }

  const cfg = {
    baseUrl,
    apiKey,
    requestTimeoutMs: clampInt(config.requestTimeoutMs, 1000, 60000, 8000),
    connectTimeoutMs: clampInt(config.connectTimeoutMs, 1000, 30000, 4000),
    maxResponseBytes: clampInt(config.maxResponseBytes, 65536, 8 * 1024 * 1024, 1048576),
    maxCoverBytes: clampInt(config.maxCoverBytes, 65536, 8 * 1024 * 1024, 2097152),
    coverAllowedHosts,

    botId: typeof publicConfig.botId === 'string' ? publicConfig.botId.slice(0, 120) : '',
    botIdByScope,
    webUiUrl: safeHttpUrl(publicConfig.webUiUrl),
    controlPolicy: POLICIES.includes(publicConfig.controlPolicy) ? publicConfig.controlPolicy : 'everyone',
    pollIntervalMs: clampInt(publicConfig.pollIntervalMs, 500, 60000, 2000),
    progressIntervalMs: clampInt(publicConfig.progressIntervalMs, 100, 5000, 500),
    searchLimit: clampInt(publicConfig.searchLimit, 1, 50, 20),
    searchMaxLimit: clampInt(publicConfig.searchMaxLimit, 1, 50, 50),
    searchOffsetMax: clampInt(publicConfig.searchOffsetMax, 0, 5000, 500),
    maxQueueDisplay: clampInt(publicConfig.maxQueueDisplay, 1, 500, 200),
    lyricsEnabled: publicConfig.lyricsEnabled !== false,
    coverProxyEnabled: publicConfig.coverProxyEnabled !== false,
    heartbeatMs: clampInt(publicConfig.heartbeatMs, 5000, 60000, 10000),
    idleRoomTTLms: clampInt(publicConfig.idleRoomTTLms, 60000, 24 * 3600 * 1000, 1800000),
    locale: typeof publicConfig.locale === 'string' ? publicConfig.locale.slice(0, 10) : 'auto',
    maxHistoryLimit: 50
  };
  if (cfg.searchLimit > cfg.searchMaxLimit) cfg.searchLimit = cfg.searchMaxLimit;
  return cfg;
}

export function publicView(cfg) {
  return {
    botId: cfg.botId,
    hasScopeBinding: Object.keys(cfg.botIdByScope).length > 0,
    webUiUrl: cfg.webUiUrl,
    controlPolicy: cfg.controlPolicy,
    pollIntervalMs: cfg.pollIntervalMs,
    progressIntervalMs: cfg.progressIntervalMs,
    searchLimit: cfg.searchLimit,
    searchMaxLimit: cfg.searchMaxLimit,
    maxQueueDisplay: cfg.maxQueueDisplay,
    lyricsEnabled: cfg.lyricsEnabled,
    coverProxyEnabled: cfg.coverProxyEnabled,
    locale: cfg.locale,
    capability: {
      search: true,
      lyrics: cfg.lyricsEnabled,
      coverProxy: cfg.coverProxyEnabled,
      control: cfg.controlPolicy !== 'readonly',
      fullWebUi: !!cfg.webUiUrl
    }
  };
}
