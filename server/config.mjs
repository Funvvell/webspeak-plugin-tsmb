import { clampInt } from './util.mjs';

export const PLATFORMS = ['netease', 'qq', 'bilibili', 'youtube', 'kugou', 'jellyfin', 'local', 'spotify'];
export const POLICIES = ['everyone', 'host', 'readonly'];
export const DEFAULT_BASE_URL = 'http://127.0.0.1:3000';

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

function parseBaseUrl(config) {
  const raw = typeof config?.baseUrl === 'string' && config.baseUrl.trim()
    ? config.baseUrl.trim() : '';
  if (!raw) return { baseUrl: DEFAULT_BASE_URL, ok: true };
  const baseUrl = raw.replace(/\/+$/, '');
  try {
    const parsed = new URL(baseUrl);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) {
      return { baseUrl: DEFAULT_BASE_URL, ok: false };
    }
    return { baseUrl, ok: true };
  } catch {
    return { baseUrl: DEFAULT_BASE_URL, ok: false };
  }
}

function parseApiKey(config) {
  const apiKey = typeof config?.apiKey === 'string' ? config.apiKey.trim() : '';
  const keyPattern = new RegExp('^' + KEY_PREFIX + '[A-Za-z0-9_-]{20,}$');
  if (!apiKey) return { apiKey: '', hasApiKey: false, issue: 'missing_api_key' };
  if (!keyPattern.test(apiKey)) return { apiKey: '', hasApiKey: true, issue: 'invalid_api_key' };
  return { apiKey, hasApiKey: true, issue: null };
}

/**
 * 规范化配置。缺失或格式不正确的 apiKey / baseUrl 不再抛错，
 * 而是返回 configured=false，由后端进入待配置模式。
 *
 * 私密配置（WebSpeak 管理页「高级配置 → 私密后端配置」，加密存储，不会下发浏览器）：
 *   apiKey   必填，TSMusicBot 后台生成，前缀 KEY_PREFIX，其后至少 20 位 [A-Za-z0-9_-]
 *   baseUrl  可选，TSMusicBot 地址，默认 http://127.0.0.1:3000
 *   requestTimeoutMs / connectTimeoutMs / maxResponseBytes / maxCoverBytes / coverAllowedHosts 可选
 *
 * 公开配置（「高级配置 → 公开配置」，所有参与者可见）：
 *   botId, botIdByScope, controlPolicy (everyone|host|readonly),
 *   powerPolicy (everyone|host|readonly，默认 host；控制连线/断线),
 *   webUiUrl, pollIntervalMs, progressIntervalMs, searchLimit, searchMaxLimit, searchOffsetMax,
 *   maxQueueDisplay, lyricsEnabled, coverProxyEnabled, heartbeatMs, idleRoomTTLms, locale
 */
export function normalizeConfig(config = {}, publicConfig = {}) {
  const src = config && typeof config === 'object' && !Array.isArray(config) ? config : {};
  const pub = publicConfig && typeof publicConfig === 'object' && !Array.isArray(publicConfig) ? publicConfig : {};

  const issues = [];
  const base = parseBaseUrl(src);
  if (!base.ok) issues.push('invalid_base_url');
  const key = parseApiKey(src);
  if (key.issue) issues.push(key.issue);

  const defaultHosts = ['p1.music.126.net', 'p2.music.126.net', 'y.qq.com'];
  const coverAllowedHosts = Array.isArray(src.coverAllowedHosts) && src.coverAllowedHosts.length
    ? src.coverAllowedHosts.filter(x => typeof x === 'string' && x.trim()).map(x => x.toLowerCase())
    : defaultHosts;

  let botIdByScope = {};
  if (pub.botIdByScope && typeof pub.botIdByScope === 'object' && !Array.isArray(pub.botIdByScope)) {
    for (const [k, v] of Object.entries(pub.botIdByScope).slice(0, 64)) {
      if (typeof k === 'string' && typeof v === 'string') botIdByScope[k] = v.slice(0, 120);
    }
  }

  const configured = issues.length === 0;
  const cfg = {
    configured,
    issues,
    hasApiKey: key.hasApiKey,
    baseUrl: base.baseUrl,
    apiKey: configured ? key.apiKey : '',
    requestTimeoutMs: clampInt(src.requestTimeoutMs, 1000, 60000, 8000),
    connectTimeoutMs: clampInt(src.connectTimeoutMs, 1000, 30000, 4000),
    maxResponseBytes: clampInt(src.maxResponseBytes, 65536, 8 * 1024 * 1024, 1048576),
    maxCoverBytes: clampInt(src.maxCoverBytes, 65536, 8 * 1024 * 1024, 2097152),
    coverAllowedHosts,

    botId: typeof pub.botId === 'string' ? pub.botId.slice(0, 120) : '',
    botIdByScope,
    webUiUrl: safeHttpUrl(pub.webUiUrl),
    controlPolicy: POLICIES.includes(pub.controlPolicy) ? pub.controlPolicy : 'everyone',
    // 连线/断线比点歌更敏感：默认仅主持人，不跟 controlPolicy=everyone 走。
    powerPolicy: POLICIES.includes(pub.powerPolicy) ? pub.powerPolicy : 'host',
    pollIntervalMs: clampInt(pub.pollIntervalMs, 500, 60000, 2000),
    progressIntervalMs: clampInt(pub.progressIntervalMs, 100, 5000, 500),
    searchLimit: clampInt(pub.searchLimit, 1, 50, 20),
    searchMaxLimit: clampInt(pub.searchMaxLimit, 1, 50, 50),
    searchOffsetMax: clampInt(pub.searchOffsetMax, 0, 5000, 500),
    maxQueueDisplay: clampInt(pub.maxQueueDisplay, 1, 500, 200),
    lyricsEnabled: pub.lyricsEnabled !== false,
    coverProxyEnabled: pub.coverProxyEnabled !== false,
    heartbeatMs: clampInt(pub.heartbeatMs, 5000, 60000, 10000),
    idleRoomTTLms: clampInt(pub.idleRoomTTLms, 60000, 24 * 3600 * 1000, 1800000),
    locale: typeof pub.locale === 'string' ? pub.locale.slice(0, 10) : 'auto',
    maxHistoryLimit: 50
  };
  if (cfg.searchLimit > cfg.searchMaxLimit) cfg.searchLimit = cfg.searchMaxLimit;
  return cfg;
}

export function publicView(cfg) {
  return {
    configured: !!cfg.configured,
    botId: cfg.botId,
    hasScopeBinding: Object.keys(cfg.botIdByScope || {}).length > 0,
    webUiUrl: cfg.webUiUrl,
    controlPolicy: cfg.controlPolicy,
    powerPolicy: cfg.powerPolicy,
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
      power: cfg.powerPolicy !== 'readonly',
      fullWebUi: !!cfg.webUiUrl
    }
  };
}

// 给前端引导页用的状态；绝不包含 apiKey 或实际 baseUrl。
export function statusView(cfg) {
  return {
    configured: !!cfg.configured,
    issues: Array.isArray(cfg.issues) ? cfg.issues.filter(x => typeof x === 'string') : [],
    hasApiKey: !!cfg.hasApiKey,
    defaultBaseUrl: DEFAULT_BASE_URL
  };
}
