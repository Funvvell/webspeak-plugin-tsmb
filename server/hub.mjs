// 按 WebSpeak 官方 watch-together 插件 server/transport.mjs 的 createHub 契约等价实现：
// appId 作 peer 键、scope.key 分组、10s heartbeat、256KiB 背压保护、signal 触发 stop。
import { randomUUID } from 'node:crypto';
import { AppError, assert, reply } from './util.mjs';

export function createHub({
  events, signal, onLeave = () => {}, formatMembers,
  limit = 128, heartbeatMs = 10000
} = {}) {
  const peers = new Map();
  let stopped = false;

  function context(req) {
    const c = req.webspeak;
    assert(c && c.apiVersion === 2 && typeof c.appId === 'string'
      && typeof c.self?.id === 'string' && typeof c.self?.nickname === 'string'
      && typeof c.scope?.key === 'string', 'CONTEXT_REQUIRED', 403);
    return c;
  }
  function peer(req) {
    const c = context(req);
    const p = peers.get(c.appId);
    assert(p && p.scope === c.scope.key, 'JOIN_REQUIRED', 403);
    p.context = c;
    return p;
  }
  function emit(p, event, data) {
    if (!p?.res || p.res.destroyed || p.res.writableEnded) return;
    if (p.res.writableLength > 256 * 1024) { p.res.destroy(); return; }
    try { p.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); }
    catch { try { p.res.destroy(); } catch { /* ignore */ } }
  }
  function list(scope) {
    return [...peers.values()]
      .filter(p => p.scope === scope)
      .sort((a, b) => a.joinedAt - b.joinedAt)
      .map(p => ({
        id: p.context.self.id,
        appId: p.id,
        nickname: p.context.self.nickname,
        joinedAt: p.joinedAt
      }));
  }
  function members(scope) { return formatMembers ? formatMembers(scope, list(scope)) : list(scope); }
  function broadcast(scope, event, data) {
    for (const p of peers.values()) if (p.scope === scope) emit(p, event, data);
  }
  function remove(id) {
    const p = peers.get(id);
    if (!p) return;
    peers.delete(id);
    try { p.res.end(); } catch { /* ignore */ }
    try { onLeave({ scopeKey: p.scope, appId: p.id, selfId: p.context.self.id }); } catch { /* ignore */ }
    broadcast(p.scope, 'members', members(p.scope));
  }
  function join(req, res) {
    const c = context(req);
    assert(!stopped, 'STOPPED', 503);
    const old = peers.get(c.appId);
    assert(old || peers.size < limit, 'ROOM_FULL', 429);
    if (old) { peers.delete(old.id); try { old.res.end(); } catch { /* ignore */ } }
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      'connection': 'keep-alive',
      'x-accel-buffering': 'no',
      'x-content-type-options': 'nosniff'
    });
    res.flushHeaders?.();
    const p = {
      id: c.appId, scope: c.scope.key, context: c, res,
      joinedAt: Date.now(), rateAt: Date.now(), requests: 0
    };
    peers.set(p.id, p);
    res.on('close', () => { if (peers.get(p.id) === p) remove(p.id); });
    return p;
  }
  function rate(p, max = 100) {
    const now = Date.now();
    if (now - p.rateAt > 10000) { p.rateAt = now; p.requests = 0; }
    assert(++p.requests <= max, 'RATE_LIMIT', 429);
  }
  const left = value => { if (value?.appId) remove(value.appId); };
  const changed = c => {
    const p = peers.get(c?.appId);
    if (!p) return;
    if (c?.scope?.key !== p.scope) remove(p.id);
    else { p.context = c; broadcast(p.scope, 'members', members(p.scope)); }
  };
  if (events && typeof events.on === 'function') {
    events.on('participantLeft', left);
    events.on('contextChanged', changed);
  }
  const timer = setInterval(() => {
    for (const p of peers.values()) emit(p, 'heartbeat', { now: Date.now() });
  }, heartbeatMs);
  timer.unref?.();
  function stop() {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    if (events && typeof events.off === 'function') {
      events.off('participantLeft', left);
      events.off('contextChanged', changed);
    } else if (events && typeof events.removeListener === 'function') {
      events.removeListener('participantLeft', left);
      events.removeListener('contextChanged', changed);
    }
    for (const id of [...peers.keys()]) remove(id);
  }
  signal?.addEventListener('abort', stop, { once: true });
  function handle(handler) {
    return async (req, res) => {
      try { await handler(req, res); }
      catch (error) {
        if (!res.headersSent) {
          const e = error instanceof AppError ? error : new AppError('APPLICATION_FAILED', 500);
          // 与上游 TSMusicBot 的 {error:"string"} 契约一致；WebUI 直接读 body.error。
          reply(res, {
            error: e.message || e.code,
            code: e.code,
            status: e.status,
            ...(e.snapshot ? { snapshot: e.snapshot } : {})
          }, e.status);
        } else { try { res.end(); } catch { /* ignore */ } }
      }
    };
  }
  return {
    peers, context, peer, emit, broadcast, list, members,
    join, remove, rate, stop, handle, id: () => randomUUID()
  };
}
