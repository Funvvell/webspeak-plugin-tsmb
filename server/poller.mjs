// 按 botId 维护单一共享轮询任务，多个 scope 复用；写操作后 refresh() 立即拉一次。
// 后端 -> 前端统一用 SSE 广播，不实现 upgrade（机器人 /ws 不支持 API Key）。
import { cleanSong, redact } from './util.mjs';

export function normalizeQueue(raw, cfg) {
  const status = raw?.status && typeof raw.status === 'object' ? raw.status : {};
  const queue = Array.isArray(raw?.queue) ? raw.queue : [];
  const elapsed = Number(status.elapsed);
  const effectiveDuration = Number(status.effectiveDuration);
  return {
    status: {
      id: String(status.id ?? ''),
      name: String(status.name ?? '').slice(0, 200),
      connected: !!status.connected,
      playing: !!status.playing,
      paused: !!status.paused,
      currentSong: cleanSong(status.currentSong),
      queueSize: Number(status.queueSize) || 0,
      volume: Math.min(100, Math.max(0, Number(status.volume) || 0)),
      playMode: ['seq', 'loop', 'random', 'rloop'].includes(status.playMode) ? status.playMode : 'seq',
      elapsed: Number.isFinite(elapsed) ? elapsed : 0,
      effectiveDuration: Number.isFinite(effectiveDuration) ? effectiveDuration : null
    },
    queue: queue.slice(0, cfg.maxQueueDisplay).map(cleanSong).filter(Boolean),
    queueTotal: queue.length,
    serverTime: Date.now()
  };
}

export function createPoller({ bot, hub, state, cfg, log = () => {}, signal } = {}) {
  const tasks = new Map();
  let stopped = false;

  function schedule(task, delay) {
    clearTimeout(task.timer);
    task.timer = setTimeout(() => { void tick(task.botId); }, delay);
    task.timer.unref?.();
  }

  function ensure(scopeKey, botId) {
    if (!botId || stopped) return;
    let task = tasks.get(botId);
    if (!task) {
      task = {
        botId, timer: null, inflight: false, pending: false, failures: 0,
        lastOkAt: 0, scopes: new Set(), lastSongKey: null
      };
      tasks.set(botId, task);
      schedule(task, 0);
    }
    task.scopes.add(scopeKey);
  }

  async function tick(botId) {
    const task = tasks.get(botId);
    if (!task || stopped) return;
    if (task.inflight) { task.pending = true; return; }
    task.inflight = true;
    try {
      const raw = await bot.queue(botId);
      const snap = normalizeQueue(raw, cfg);
      for (const scopeKey of task.scopes) {
        state.setSnapshot(scopeKey, snap);
        state.bump(scopeKey);
        hub.broadcast(scopeKey, 'state', snap);
        // 与机器人 /ws 同名事件，供整页移植后的 WebUI useWebSocket composable 消费。
        hub.broadcast(scopeKey, 'stateChange', { botId, status: snap.status, queue: snap.queue });
      }
      const song = snap.status.currentSong;
      const key = song ? song.id + '|' + song.platform : '';
      if (cfg.lyricsEnabled && song && key !== task.lastSongKey) {
        task.lastSongKey = key;
        let text = '';
        try {
          const result = await bot.lyrics({ id: song.id, platform: song.platform });
          if (typeof result?.lyrics === 'string') text = result.lyrics.slice(0, 20000);
        } catch { /* 歌词不可用不应影响状态 */ }
        for (const scopeKey of task.scopes) hub.broadcast(scopeKey, 'lyrics', { key, lyrics: text });
      }
      if (task.failures) {
        task.failures = 0;
        for (const scopeKey of task.scopes) hub.broadcast(scopeKey, 'bot:online', { at: Date.now() });
      }
      task.lastOkAt = Date.now();
    } catch (error) {
      task.failures += 1;
      if (task.failures === 3) {
        for (const scopeKey of task.scopes) {
          hub.broadcast(scopeKey, 'bot:offline', {
            since: task.lastOkAt,
            code: error?.code || 'BOT_UNAVAILABLE'
          });
        }
      }
      log('debug', 'poll failed: ' + redact(error?.message || ''));
    } finally {
      task.inflight = false;
      if (stopped) return;
      if (task.pending) { task.pending = false; schedule(task, 0); }
      else {
        const backoff = task.failures
          ? Math.min(cfg.pollIntervalMs * 2 ** task.failures, cfg.pollIntervalMs * 8)
          : cfg.pollIntervalMs;
        schedule(task, backoff);
      }
    }
  }

  function refresh(botId) {
    const task = tasks.get(botId);
    if (task) schedule(task, 0);
  }
  function status(botId) {
    const task = botId ? tasks.get(botId) : null;
    return {
      reachable: task ? task.failures < 3 : true,
      lastOkAt: task?.lastOkAt || 0,
      failures: task?.failures || 0
    };
  }
  function stop() {
    stopped = true;
    for (const task of tasks.values()) clearTimeout(task.timer);
    tasks.clear();
  }
  signal?.addEventListener('abort', stop, { once: true });

  return { ensure, refresh, tick, status, stop, tasks };
}
