// 整页移植模式：TSMusicBot 的 Vue WebUI 原样托管在插件独立源，
// 后端做「透明 REST 代理 + 伪会话 + SSE 事件桥 + 管理面拦截」。
// API Key 只存在于本进程内存中，绝不下发到浏览器。
import { AppError, assert, requireWspeak, reply, fetchWithLimit } from './util.mjs';
import { RATE_RULES } from './authz.mjs';

const WRITE_METHODS = ['POST', 'PUT', 'DELETE', 'PATCH'];

// 插件后端持有服务端 Key，不能把账号、密钥、审计、平台登录、配置写入与
// 文件上传等管理面能力下放给所有 WebSpeak 用户。
const ALWAYS_BLOCKED = [
  /^\/api\/keys(\/|$)/,
  /^\/api\/users(\/|$)/,
  /^\/api\/audit(\/|$)/,
  /^\/api\/auth\//,
  /^\/api\/spotify\//,
  /^\/api\/session\/(login|logout|setup|guest|change-password|preferences)$/,
  /^\/api\/music\/local\/upload$/
];
const ADMIN_WRITE = /^\/api\/bot(\/|$)/;
const CONFIG_WRITE = /^\/api\/(music\/quality|player\/[^/]+\/profile)$/;
const PLAYER_BOT = /^\/api\/player\/([^/]+)(?:\/|$)/;

// 让 WebUI 的登录守卫通过，但不暴露机器人真实账号体系。
const FAKE_USER = Object.freeze({
  id: 'webspeak',
  username: 'WebSpeak',
  role: 'member',
  capabilities: ['player.control', 'player.queue'],
  bots: 'all',
  guest: null,
  accentColor: null
});

// 上游错误契约是 {error:"string"}，WebUI 直接读 body.error；额外附 code/status 便于排错。
function replyError(res, status, code, message) {
  return reply(res, { error: message || code, code, status }, status);
}

export function createRouter({ cfg, bot, poller, hub, state, limiter, log = () => {}, signal } = {}) {
  async function rawBody(req, limit = 2 * 1024 * 1024) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) { req.resume(); throw new AppError('PAYLOAD_TOO_LARGE', 413); }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  async function proxy(req, res, url, method, scopeKey) {
    // 管理员配置了 botId / botIdByScope 时必须真正生效，否则作用域形同虚设。
    const allowed = cfg.botIdByScope?.[scopeKey] || cfg.botId;
    if (allowed) {
      const match = PLAYER_BOT.exec(url.pathname);
      if (match && decodeURIComponent(match[1]) !== String(allowed)) {
        return replyError(res, 403, 'BOT_FORBIDDEN', '该机器人不在当前作用域允许范围内');
      }
    }

    const body = WRITE_METHODS.includes(method) ? await rawBody(req) : undefined;
    const headers = {
      authorization: 'Bearer ' + cfg.apiKey,
      accept: req.headers.accept || 'application/json, */*'
    };
    if (body && body.length) headers['content-type'] = req.headers['content-type'] || 'application/json';
    // 不转发 cookie / 主站授权头；机器人对纯 API Key 的请求跳过 CSRF。
    const upstream = await fetchWithLimit(cfg.baseUrl + url.pathname + url.search, {
      method,
      headers,
      body: body && body.length ? body : undefined,
      timeoutMs: cfg.requestTimeoutMs,
      maxBytes: cfg.maxResponseBytes,
      signal,
      retries: 0
    });

    // 上游 401 只可能是服务端 Key 失效；透传 401 会让 WebUI 跳登录页，
    // 而登录端点又被本代理拦截，形成无法退出的死循环。
    if (upstream.status === 401) {
      return replyError(res, 502, 'BOT_UNAUTHORIZED', 'API Key 无效或已吊销，请管理员更新插件 serverConfig 后重载');
    }
    const outHeaders = {
      'content-type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff'
    };
    const location = upstream.headers.get('location');
    if (location) outHeaders.location = location;
    res.writeHead(upstream.status, outHeaders);
    res.end(upstream.body);
  }

  // 解析 botId、启动共享轮询，并在需要时返回机器人列表供 SSE init 使用。
  async function ensurePoller(scopeKey) {
    const room = state.room(scopeKey);
    let botId = cfg.botIdByScope?.[scopeKey] || cfg.botId || room.botId;
    let bots = null;
    if (!botId) {
      try {
        const data = await bot.listBots();
        bots = Array.isArray(data?.bots) ? data.bots : [];
      } catch (error) {
        log('debug', 'bot discovery failed: ' + String(error?.message || ''));
        bots = [];
      }
      if (bots.length === 1 && bots[0]?.id) botId = String(bots[0].id);
      else {
        const first = bots.find(item => item?.connected && item?.id);
        if (first) botId = String(first.id);
      }
    }
    if (botId) { state.setBotId(scopeKey, botId); poller.ensure(scopeKey, botId); }
    return { botId, bots };
  }

  async function route(req, res) {
    const c = requireWspeak(req);
    const url = new URL(req.url || '/', 'http://app.local');
    const pathname = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const scopeKey = c.scope.key;
    const isWrite = WRITE_METHODS.includes(method);

    // WebUI 的 useWebSocket composable 改为 EventSource，事件名与机器人 /ws 一致。
    if (method === 'GET' && pathname === '/events') {
      const peer = hub.join(req, res);
      // 必须先加载持久化房间，否则会覆盖已保存的 hostId / botId。
      const room = await state.ensure(scopeKey);
      if (cfg.controlPolicy === 'host' && !room.hostId) state.setHost(scopeKey, c.self.id);
      const { bots } = await ensurePoller(scopeKey);
      const snap = state.getSnapshot(scopeKey);
      hub.emit(peer, 'init', { bots: bots || (snap ? [snap.status] : []) });
      return;
    }

    // 伪会话端点：不转发到机器人，避免登录页 / 首次设置页出现。
    if (pathname === '/api/session/needs-setup') {
      return reply(res, { needsSetup: false, guestAllowed: false }, 200);
    }
    if (pathname === '/api/session/me') return reply(res, FAKE_USER, 200);

    const blocked = ALWAYS_BLOCKED.some(re => re.test(pathname))
      || (isWrite && (ADMIN_WRITE.test(pathname) || CONFIG_WRITE.test(pathname)));
    if (blocked) {
      return replyError(res, 403, 'FORBIDDEN', '该管理操作请在机器人完整 WebUI 中完成');
    }
    if (isWrite && cfg.controlPolicy === 'readonly') {
      return replyError(res, 403, 'READONLY', '当前为只读模式');
    }
    assert(limiter.check(c.self.id, isWrite ? RATE_RULES.control : RATE_RULES.read), 'RATE_LIMITED', 429);
    if (!pathname.startsWith('/api/')) throw new AppError('NOT_FOUND', 404);

    const room = await state.ensure(scopeKey);
    state.touch(scopeKey);
    if (cfg.controlPolicy === 'host') {
      if (!room.hostId && hub.list(scopeKey).length) state.setHost(scopeKey, c.self.id);
      if (isWrite) assert(room.hostId === c.self.id, 'POLICY_DENIED', 403, '仅主持人可以操作');
    }

    await ensurePoller(scopeKey);
    await proxy(req, res, url, method, scopeKey);
  }

  return { route };
}
