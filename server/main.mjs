import { normalizeConfig, statusView } from './config.mjs';
import { createRateLimiter } from './authz.mjs';
import { createState } from './state.mjs';
import { createBotClient } from './bot.mjs';
import { createHub } from './hub.mjs';
import { createPoller } from './poller.mjs';
import { createRouter } from './routes.mjs';
import { subscribeEvents, requireWspeak, reply, AppError } from './util.mjs';

function wrapHandle(handler) {
  return async (req, res) => {
    try { await handler(req, res); }
    catch (error) {
      if (!res.headersSent) {
        const e = error instanceof AppError ? error : new AppError('APPLICATION_FAILED', 500);
        reply(res, { error: { code: e.code, message: e.message } }, e.status);
      } else { try { res.end(); } catch { /* ignore */ } }
    }
  };
}

function unconfiguredApp(cfg) {
  return {
    handle: wrapHandle((req, res) => {
      requireWspeak(req);
      const url = new URL(req.url || '/', 'http://app.local');
      const method = (req.method || 'GET').toUpperCase();
      if (method === 'GET' && url.pathname === '/api/webspeak/status') {
        return reply(res, statusView(cfg));
      }
      return reply(res, {
        error: { code: 'UNCONFIGURED', message: '请先在 WebSpeak 管理页的「配置插件 → 高级配置」中填写 API Key' }
      }, 503);
    }),
    stop() {}
  };
}

export default async function activate({
  dataDir, config = {}, publicConfig = {}, events, signal, log = () => {}
}) {
  const cfg = normalizeConfig(config, publicConfig);
  if (!cfg.configured) {
    log('info', 'plugin unconfigured; serve setup guide until a valid API Key is saved');
    return unconfiguredApp(cfg);
  }

  const limiter = createRateLimiter();
  const state = createState({ dataDir, cfg, log });
  const bot = createBotClient({ cfg, signal, log });

  let hub;
  const onLeave = ({ scopeKey, selfId }) => {
    state.handoffHost(scopeKey, selfId, hub.list(scopeKey));
    state.touch(scopeKey);
  };
  hub = createHub({
    events, signal, onLeave, heartbeatMs: cfg.heartbeatMs,
    formatMembers: (scope, members) => ({
      members,
      hostId: state.room(scope).hostId,
      policy: cfg.controlPolicy,
      powerPolicy: cfg.powerPolicy
    })
  });

  const poller = createPoller({ bot, hub, state, cfg, log, signal });
  const unsub = subscribeEvents(events, {
    participantJoined: payload => {
      const c = payload?.context ?? payload;
      const scopeKey = c?.scope?.key;
      if (!scopeKey) return;
      state.touch(scopeKey);
      hub.broadcast(scopeKey, 'members', hub.members(scopeKey));
    },
    contextChanged: payload => {
      const c = payload?.context ?? payload;
      if (c?.scope?.key) state.touch(c.scope.key);
    }
  });

  const router = createRouter({ cfg, bot, poller, hub, state, limiter, log, signal });

  let stopped = false;
  async function stop() {
    if (stopped) return;
    stopped = true;
    await Promise.allSettled([
      Promise.resolve(poller.stop()),
      Promise.resolve(hub.stop()),
      state.flush(),
      Promise.resolve(state.close()),
      Promise.resolve(bot.close()),
      Promise.resolve(limiter.close())
    ]);
    unsub();
  }
  signal?.addEventListener('abort', () => { void stop(); }, { once: true });

  return {
    handle: hub.handle((req, res) => router.route(req, res)),
    // 不提供 upgrade：SSE 走普通 HTTP 响应，机器人 /ws 不支持 API Key。
    stop
  };
}
