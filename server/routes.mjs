// 整页移植模式：TSMusicBot 的 Vue WebUI 原样托管在插件独立源，
// 后端做「透明 REST 代理 + 伪会话 + SSE 事件桥 + 管理面拦截」。
// API Key 只存在于本进程内存中，绝不下发到浏览器。
import { AppError, assert, requireWspeak, reply, fetchWithLimit } from './util.mjs';
import { statusView } from './config.mjs';
import {
  RATE_RULES,
  isBotPowerWrite,
  authorizePower,
  canGrantBotManage
} from './authz.mjs';

const WRITE_METHODS = ['POST', 'PUT', 'DELETE', 'PATCH'];

// 插件后端持有服务端 Key，不能把账号、密钥、审计、平台登录与文件上传等
// 管理面能力下放给所有 WebSpeak 用户。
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

const BASE_CAPABILITIES = Object.freeze(['player.control', 'player.queue']);

function buildFakeUser({ context, room, cfg }) {
  const capabilities = [...BASE_CAPABILITIES];
  // 仅在通过 powerPolicy 后附带 bot.manage，供设置页显示连线/断线入口；
  // 其它管理写操作仍由下方 ADMIN_WRITE 拦截。
  if (canGrantBotManage({ context, room, policy: cfg.powerPolicy })) {
    capabilities.push('bot.manage');
  }
  return {
    id: 'webspeak',
    username: 'WebSpeak',
    role: 'member',
    capabilities,
    bots: 'all',
    guest: null,
    accentColor: null
  };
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

  async function proxy(req, res, url, method) {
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
    res.writeHead(upstream.status, {
      'content-type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff'
    });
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

  function maybeClaimHost(scopeKey, selfId) {
    const room = state.room(scopeKey);
    if (!room.hostId) state.setHost(scopeKey, selfId);
    return room;
  }

  async function route(req, res) {
    const c = requireWspeak(req);
    const url = new URL(req.url || '/', 'http://app.local');
    const pathname = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const scopeKey = c.scope.key;
    const isWrite = WRITE_METHODS.includes(method);
    const powerWrite = isBotPowerWrite(method, pathname);

    // 配置状态给前端引导页使用；响应中不含 apiKey / baseUrl。
    if (method === 'GET' && pathname === '/api/webspeak/status') {
      return reply(res, statusView(cfg));
    }
    if (!cfg.configured) {
      return reply(res, {
        error: { code: 'UNCONFIGURED', message: '请先在 WebSpeak 管理页的「配置插件 → 高级配置」中填写 API Key' }
      }, 503);
    }

    // WebUI 的 useWebSocket composable 改为 EventSource，事件名与机器人 /ws 一致。
    if (method === 'GET' && pathname === '/events') {
      const peer = hub.join(req, res);
      const room = state.room(scopeKey);
      if ((cfg.controlPolicy === 'host' || cfg.powerPolicy === 'host') && !room.hostId) {
        state.setHost(scopeKey, c.self.id);
      }
      const { bots } = await ensurePoller(scopeKey);
      const snap = state.getSnapshot(scopeKey);
      hub.emit(peer, 'init', { bots: bots || (snap ? [snap.status] : []) });
      return;
    }

    // 伪会话端点：不转发到机器人，避免登录页 / 首次设置页出现。
    if (pathname === '/api/session/needs-setup') {
      return reply(res, { needsSetup: false, guestAllowed: false }, 200);
    }
    if (pathname === '/api/session/me') {
      const room = await state.ensure(scopeKey);
      if (cfg.powerPolicy === 'host' && !room.hostId && hub.list(scopeKey).length) {
        state.setHost(scopeKey, c.self.id);
      }
      return reply(res, buildFakeUser({ context: c, room: state.room(scopeKey), cfg }), 200);
    }

    if (ALWAYS_BLOCKED.some(re => re.test(pathname))) {
      return reply(res, {
        error: { code: 'FORBIDDEN', message: '该管理操作请在机器人完整 WebUI 中完成' }
      }, 403);
    }

    // 其它 /api/bot 写操作仍拦截；仅 start/stop 走独立 powerPolicy。
    if (isWrite && ADMIN_WRITE.test(pathname) && !powerWrite) {
      return reply(res, {
        error: { code: 'FORBIDDEN', message: '该管理操作请在机器人完整 WebUI 中完成' }
      }, 403);
    }

    if (powerWrite) {
      assert(limiter.check(c.self.id, RATE_RULES.control), 'RATE_LIMITED', 429);
      const room = await state.ensure(scopeKey);
      state.touch(scopeKey);
      if (cfg.powerPolicy === 'host') {
        if (!room.hostId && hub.list(scopeKey).length) state.setHost(scopeKey, c.self.id);
        // 尚无 SSE 成员时，允许首个写操作者认领主持人（与 controlPolicy=host 行为一致）。
        if (!room.hostId) maybeClaimHost(scopeKey, c.self.id);
      }
      authorizePower({ context: c, room: state.room(scopeKey), policy: cfg.powerPolicy });
      await ensurePoller(scopeKey);
      await proxy(req, res, url, method);
      return;
    }

    if (isWrite && cfg.controlPolicy === 'readonly') {
      return reply(res, { error: { code: 'READONLY', message: '当前为只读模式' } }, 403);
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
    await proxy(req, res, url, method);
  }

  return { route };
}
