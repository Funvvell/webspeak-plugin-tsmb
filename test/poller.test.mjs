import test from 'node:test';
import assert from 'node:assert/strict';
import { createPoller, normalizeQueue } from '../server/poller.mjs';

const cfg = { pollIntervalMs: 20, maxQueueDisplay: 2, lyricsEnabled: false };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function harness(overrides = {}) {
  const calls = { queue: 0 };
  const broadcasts = [];
  const bot = {
    queue: async () => {
      calls.queue += 1;
      if (overrides.fail) throw Object.assign(new Error('down'), { code: 'BOT_UNAVAILABLE' });
      return {
        status: {
          id: 'b1', name: 'Bot', connected: true, playing: true, paused: false,
          currentSong: { id: 's1', name: 'Song', duration: 200, platform: 'netease' },
          queueSize: 3, volume: 70, playMode: 'loop', elapsed: 12
        },
        queue: [
          { id: 's1', name: 'A' }, { id: 's2', name: 'B' }, { id: 's3', name: 'C' }
        ]
      };
    },
    lyrics: async () => ({ lyrics: '' })
  };
  const hub = { broadcast: (scope, event, data) => broadcasts.push({ scope, event, data }) };
  const state = {
    setSnapshot: () => {}, bump: () => 1
  };
  const poller = createPoller({ bot, hub, state, cfg, log: () => {} });
  return { poller, calls, broadcasts };
}

test('normalizeQueue 裁剪队列并保留 queueTotal 与白名单状态', () => {
  const raw = {
    status: { id: 'b1', name: 'Bot', connected: true, playing: true, paused: false, queueSize: 3, volume: 170, playMode: 'weird', elapsed: 5, currentSong: { id: 'x', name: 'X', secret: 'leak' } },
    queue: [{ id: '1' }, { id: '2' }, { id: '3' }]
  };
  const snap = normalizeQueue(raw, cfg);
  assert.equal(snap.queue.length, 2);
  assert.equal(snap.queueTotal, 3);
  assert.equal(snap.status.volume, 100);
  assert.equal(snap.status.playMode, 'seq');
  assert.equal('secret' in snap.status.currentSong, false);
  assert.equal(typeof snap.serverTime, 'number');
});

test('多个 scope 复用同一 PollTask 并各自收到广播', async () => {
  const { poller, calls, broadcasts } = harness();
  poller.ensure('s1', 'b1');
  poller.ensure('s2', 'b1');
  assert.equal(poller.tasks.size, 1);
  assert.equal(poller.tasks.get('b1').scopes.size, 2);
  await sleep(80);
  assert.ok(calls.queue >= 1);
  const states = broadcasts.filter(b => b.event === 'state');
  const scopes = new Set(states.map(b => b.scope));
  assert.ok(scopes.has('s1') && scopes.has('s2'));
  poller.stop();
});

test('refresh 合并在途请求，不会重复并发拉取', async () => {
  const { poller, calls } = harness();
  poller.ensure('s1', 'b1');
  for (let i = 0; i < 10; i++) poller.refresh('b1');
  await sleep(60);
  assert.ok(calls.queue <= 3, '并发刷新应合并，实际请求数 ' + calls.queue);
  poller.stop();
});

test('连续失败达到阈值广播 bot:offline，stop 清理定时器', async () => {
  const { poller, broadcasts } = harness({ fail: true });
  poller.ensure('s1', 'b1');
  await sleep(180);
  assert.ok(broadcasts.some(b => b.event === 'bot:offline'));
  assert.equal(poller.status('b1').reachable, false);
  poller.stop();
  assert.equal(poller.tasks.size, 0);
});
