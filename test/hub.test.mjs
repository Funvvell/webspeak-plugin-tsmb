import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHub } from '../server/hub.mjs';

function makeRes() {
  const res = new EventEmitter();
  res.headersSent = false;
  res.writableEnded = false;
  res.destroyed = false;
  res.writableLength = 0;
  res.chunks = [];
  res.writeHead = function (status, headers) {
    this.statusCode = status;
    this.headers = headers;
    this.headersSent = true;
    return this;
  };
  res.flushHeaders = function () { this.headersSent = true; };
  res.write = function (chunk) { this.chunks.push(String(chunk)); return true; };
  res.end = function (chunk) {
    if (chunk !== undefined) this.chunks.push(String(chunk));
    this.writableEnded = true;
    this.emit('close');
    return this;
  };
  res.destroy = function () { this.destroyed = true; return this; };
  return res;
}
const ctx = (appId, scope) => ({
  apiVersion: 2, appId,
  self: { id: appId, nickname: 'User ' + appId },
  scope: { type: 'server', key: scope }
});
const text = res => res.chunks.join('');

test('join 写 SSE 头，broadcast 按 scope 隔离', () => {
  const controller = new AbortController();
  const hub = createHub({ events: new EventEmitter(), signal: controller.signal, heartbeatMs: 60000 });
  const r1 = makeRes(), r2 = makeRes();
  hub.join({ webspeak: ctx('a1', 's1') }, r1);
  hub.join({ webspeak: ctx('a2', 's2') }, r2);
  assert.equal(r1.headersSent, true);
  assert.equal(r1.headers['content-type'].startsWith('text/event-stream'), true);
  assert.equal(r1.headers['x-accel-buffering'], 'no');
  hub.broadcast('s1', 'state', { count: 7 });
  assert.match(text(r1), /event: state/);
  assert.match(text(r1), /"count":7/);
  assert.equal(text(r2).includes('event: state'), false);
  hub.stop();
});

test('list / members 按加入顺序，formatMembers 附带 hostId', () => {
  const controller = new AbortController();
  const hub = createHub({
    events: new EventEmitter(), signal: controller.signal, heartbeatMs: 60000,
    formatMembers: (scope, members) => ({ members, hostId: members[0]?.id || null })
  });
  hub.join({ webspeak: ctx('a1', 's1') }, makeRes());
  hub.join({ webspeak: ctx('a2', 's1') }, makeRes());
  assert.deepEqual(hub.list('s1').map(p => p.id), ['a1', 'a2']);
  assert.equal(hub.members('s1').hostId, 'a1');
  hub.stop();
});

test('peer 未加入时拒绝；rate 每 10 秒窗口限流', () => {
  const controller = new AbortController();
  const hub = createHub({ events: new EventEmitter(), signal: controller.signal, heartbeatMs: 60000 });
  const res = makeRes();
  const req = { webspeak: ctx('a1', 's1') };
  assert.throws(() => hub.peer(req), /JOIN_REQUIRED/);
  const peer = hub.join(req, res);
  for (let i = 0; i < 3; i++) hub.rate(peer, 3);
  assert.throws(() => hub.rate(peer, 3), /RATE_LIMIT/);
  hub.stop();
});

test('stop 关闭全部 SSE 并移除事件监听', () => {
  const events = new EventEmitter();
  const controller = new AbortController();
  const hub = createHub({ events, signal: controller.signal, heartbeatMs: 60000 });
  const res = makeRes();
  hub.join({ webspeak: ctx('a1', 's1') }, res);
  assert.equal(events.listenerCount('participantLeft'), 1);
  hub.stop();
  assert.equal(res.writableEnded, true);
  assert.equal(hub.peers.size, 0);
  assert.equal(events.listenerCount('participantLeft'), 0);
});
