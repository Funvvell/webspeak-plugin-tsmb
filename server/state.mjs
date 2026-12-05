// 按 WebSpeak 官方 watch-together 插件 server/state.mjs 的房间/持久化/host 交接契约等价实现。
// 只持久化控制面（botId / hostId / revision）；播放快照永不落盘。
import { randomUUID } from 'node:crypto';
import { readFile, writeFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { scopeFile, sha256 } from './util.mjs';

export function createState({ dataDir, cfg, log = () => {} } = {}) {
  const rooms = new Map();
  const dirty = new Set();

  function room(scopeKey) {
    let r = rooms.get(scopeKey);
    if (!r) {
      r = {
        scopeKey, botId: null, hostId: null, revision: 0,
        snapshot: null, lastActiveAt: Date.now(), loaded: false
      };
      rooms.set(scopeKey, r);
    }
    return r;
  }

  async function ensure(scopeKey) {
    const r = room(scopeKey);
    r.lastActiveAt = Date.now();
    if (r.loaded) return r;
    r.loaded = true;
    try {
      const data = JSON.parse(await readFile(path.join(dataDir, scopeFile(scopeKey)), 'utf8'));
      if (data && data.version === 1) {
        if (typeof data.botId === 'string') r.botId = data.botId;
        if (typeof data.hostId === 'string') r.hostId = data.hostId;
        if (Number.isFinite(data.revision)) r.revision = data.revision;
      }
    } catch { /* 首次运行或文件损坏 */ }
    return r;
  }

  async function persist(scopeKey) {
    const r = room(scopeKey);
    const target = path.join(dataDir, scopeFile(scopeKey));
    const tmp = path.join(dataDir, '.' + sha256(scopeKey) + '.' + randomUUID() + '.tmp');
    try {
      await writeFile(tmp, JSON.stringify({
        version: 1, botId: r.botId, hostId: r.hostId, revision: r.revision
      }), { flag: 'wx', mode: 0o600 });
      await rename(tmp, target);
    } catch (error) {
      try { await unlink(tmp); } catch { /* ignore */ }
      throw error;
    }
  }

  const touch = scopeKey => { room(scopeKey).lastActiveAt = Date.now(); };
  function setHost(scopeKey, selfId) {
    const r = room(scopeKey);
    if (r.hostId !== selfId) { r.hostId = selfId; dirty.add(scopeKey); }
  }
  function handoffHost(scopeKey, leftId, candidates = []) {
    const r = room(scopeKey);
    if (r.hostId !== leftId) return;
    r.hostId = candidates.length ? candidates[0].id : null;
    dirty.add(scopeKey);
  }
  const bump = scopeKey => { const r = room(scopeKey); r.revision += 1; return r.revision; };
  const setSnapshot = (scopeKey, snap) => { room(scopeKey).snapshot = snap; };
  const getSnapshot = scopeKey => room(scopeKey).snapshot;
  function setBotId(scopeKey, botId) {
    const r = room(scopeKey);
    if (r.botId !== botId) { r.botId = botId; dirty.add(scopeKey); }
  }
  async function flush() {
    for (const key of [...dirty]) {
      try { await persist(key); dirty.delete(key); }
      catch { log('debug', 'state flush failed'); }
    }
  }
  function gc() {
    const cutoff = Date.now() - (cfg?.idleRoomTTLms || 1800000);
    for (const [key, r] of rooms) if (r.lastActiveAt < cutoff && !dirty.has(key)) rooms.delete(key);
  }
  const gcTimer = setInterval(gc, 300000);
  gcTimer.unref?.();
  function close() { clearInterval(gcTimer); }

  return {
    room, ensure, touch, setHost, handoffHost, bump,
    setSnapshot, getSnapshot, setBotId, flush, gc, close
  };
}
