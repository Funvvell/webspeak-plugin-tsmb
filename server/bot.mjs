// TSMusicBot REST 适配器。API Key 只在本模块内读取并组装 Authorization 头，
// 绝不进入响应体、日志、dataDir 或错误对象。零第三方依赖，仅用 Node 22 内置 fetch。
import { AppError, assert, fetchWithLimit, pick, redact, assertPublicUrl } from './util.mjs';
import { ACTIONS, PROFILE_FIELDS } from './actions.mjs';

function mapBotError(res) {
  let upstream = '';
  try {
    const parsed = JSON.parse(res.body.toString('utf8'));
    if (typeof parsed?.error === 'string') upstream = String(redact(parsed.error)).slice(0, 200).replace(/[\r\n]+/g, ' ');
  } catch { /* ignore */ }
  const status = res.status;
  if (status === 401) return new AppError('BOT_UNAUTHORIZED', 502, 'API Key 无效或已吊销，请管理员更新插件私密配置后重载');
  if (status === 403) return new AppError('FORBIDDEN', 403, 'API Key 账号缺少 player.control / player.queue 能力或机器人访问权');
  if (status === 429) return new AppError('RATE_LIMITED', 429, '上游请求过于频繁');
  if (status === 400) return new AppError('BAD_REQUEST', 400, upstream || '上游参数错误');
  if (status === 404) return new AppError('NOT_FOUND', 404, '资源不存在');
  if (status === 409) return new AppError('CONFLICT', 409, upstream || '上游冲突');
  return new AppError('BOT_UNAVAILABLE', 502, upstream ? '上游错误: ' + upstream : '机器人不可用');
}

export function createBotClient({ cfg, signal, log = () => {} } = {}) {
  const controller = new AbortController();
  const effectiveSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const headers = () => ({
    authorization: 'Bearer ' + cfg.apiKey,
    accept: 'application/json',
    'content-type': 'application/json'
  });

  async function request(method, pathname, { body, query, retries = 0, maxBytes = cfg.maxResponseBytes } = {}) {
    const url = new URL(cfg.baseUrl + pathname);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
      }
    }
    const res = await fetchWithLimit(url.href, {
      method,
      headers: headers(),
      body: body === undefined ? undefined : JSON.stringify(body),
      timeoutMs: cfg.requestTimeoutMs,
      maxBytes,
      signal: effectiveSignal,
      retries
    });
    if (res.status >= 400) throw mapBotError(res);
    try { return JSON.parse(res.body.toString('utf8')); }
    catch { throw new AppError('BOT_BAD_RESPONSE', 502, '上游返回的不是合法 JSON'); }
  }

  const player = (botId, suffix) => '/api/player/' + encodeURIComponent(botId) + suffix;
  const music = suffix => '/api/music/' + suffix;

  async function control(botId, action, payload = {}) {
    const def = ACTIONS[action];
    assert(def, 'INVALID_ARGUMENT', 400, '未知操作');
    let pathname = player(botId, def.path);
    if (def.path.includes(':index')) pathname = pathname.replace(':index', encodeURIComponent(String(payload.index)));
    const fields = Object.keys(def.schema);
    const body = fields.length ? pick(payload, fields) : undefined;
    // 控制类 POST/DELETE 绝不重试，避免重复点歌或重复切歌。
    const result = await request(def.method, pathname, { body, retries: 0 });
    return { message: typeof result?.message === 'string' ? result.message.slice(0, 200) : '' };
  }

  async function cover(rawUrl) {
    const res = await fetchWithLimit(rawUrl, {
      method: 'GET',
      headers: { accept: 'image/*' },
      timeoutMs: cfg.connectTimeoutMs,
      maxBytes: cfg.maxCoverBytes,
      signal: effectiveSignal,
      redirectLimit: 2,
      validate: u => assertPublicUrl(u, { allowedHosts: cfg.coverAllowedHosts })
    });
    if (res.status >= 400) throw new AppError('COVER_FETCH_FAILED', 502, '封面获取失败');
    const type = (res.headers.get('content-type') || '').split(';')[0].trim();
    assert(/^image\//i.test(type), 'COVER_BAD_TYPE', 502, '封面不是图片');
    return { body: res.body, type };
  }

  function close() { controller.abort(); }
  signal?.addEventListener('abort', close, { once: true });

  return {
    health: () => request('GET', '/api/health', { retries: 1 }),
    listBots: () => request('GET', '/api/bot', { retries: 2 }),
    queue: botId => request('GET', player(botId, '/queue'), { retries: 2 }),
    elapsed: botId => request('GET', player(botId, '/elapsed'), { retries: 2 }),
    history: (botId, limit = 50) => request('GET', player(botId, '/history'), { query: { limit }, retries: 2 }),
    profile: botId => request('GET', player(botId, '/profile'), { retries: 1 }),
    setProfile: (botId, patch) => request('PUT', player(botId, '/profile'), { body: pick(patch, PROFILE_FIELDS) }),
    control,
    search: q => request('GET', music('search'), { query: q, retries: 1 }),
    searchAll: q => request('GET', music('search/all'), { query: q, retries: 1 }),
    song: q => request('GET', music('song/' + encodeURIComponent(q.id)), { query: { platform: q.platform }, retries: 1 }),
    album: q => request('GET', music('album/' + encodeURIComponent(q.id)), { query: { platform: q.platform }, retries: 1 }),
    playlist: q => request('GET', music('playlist/' + encodeURIComponent(q.id)), { query: { platform: q.platform }, retries: 1 }),
    playlistDetail: q => request('GET', music('playlist/' + encodeURIComponent(q.id) + '/detail'), { query: { platform: q.platform }, retries: 1 }),
    lyrics: q => request('GET', music('lyrics/' + encodeURIComponent(q.id)), { query: { platform: q.platform }, retries: 1 }),
    providers: () => request('GET', music('providers'), { retries: 2 }),
    quality: () => request('GET', music('quality'), { retries: 1 }),
    recommendPlaylists: q => request('GET', music('recommend/playlists'), { query: q, retries: 1 }),
    recommendSongs: q => request('GET', music('recommend/songs'), { query: q, retries: 1 }),
    cover,
    close,
    _log: log
  };
}
