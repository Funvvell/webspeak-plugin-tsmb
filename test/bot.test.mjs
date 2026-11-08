import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createBotClient } from '../server/bot.mjs';
import { normalizeConfig } from '../server/config.mjs';
import { AppError } from '../server/util.mjs';

const KEY = 'tsm' + 'b_' + 'E'.repeat(40);

test('Bearer 鉴权、错误映射、POST 不重试、响应不含 Key', async () => {
  const seen = { auth: [], posts: 0, deletes: 0 };
  const server = http.createServer((req, res) => {
    seen.auth.push(req.headers.authorization || '');
    res.setHeader('content-type', 'application/json');
    if (req.method === 'POST') seen.posts += 1;
    if (req.method === 'DELETE') seen.deletes += 1;
    if (req.url === '/api/health') { res.end(JSON.stringify({ status: 'ok' })); return; }
    if (req.url === '/api/bot') { res.end(JSON.stringify({ bots: [{ id: 'b1', name: 'Bot', connected: true }] })); return; }
    if (req.url === '/api/player/b1/queue') {
      if (seen.posts > 0 && req.url.includes('fail')) { res.writeHead(500); res.end('{}'); return; }
      res.end(JSON.stringify({
        status: { id: 'b1', name: 'Bot', connected: true, playing: false, paused: false, queueSize: 0, volume: 50, playMode: 'seq', elapsed: 0 },
        queue: []
      }));
      return;
    }
    if (req.url === '/api/player/b1/pause') { res.writeHead(500); res.end(JSON.stringify({ error: 'internal' })); return; }
    if (req.url === '/api/player/b1/queue/0') { res.end(JSON.stringify({ message: 'removed' })); return; }
    if (req.url === '/api/unauthorized') { res.writeHead(401); res.end(JSON.stringify({ error: 'invalid api key' })); return; }
    res.writeHead(404); res.end(JSON.stringify({ error: 'not found' }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const cfg = normalizeConfig({
    baseUrl: 'http://127.0.0.1:' + port, apiKey: KEY,
    requestTimeoutMs: 2000, maxResponseBytes: 1 << 20
  }, {});
  const controller = new AbortController();
  const bot = createBotClient({ cfg, signal: controller.signal });
  try {
    const health = await bot.health();
    assert.equal(health.status, 'ok');
    assert.ok(seen.auth.every(h => h === 'Bearer ' + KEY));

    const bots = await bot.listBots();
    assert.equal(bots.bots[0].id, 'b1');
    const queue = await bot.queue('b1');
    assert.equal(queue.status.id, 'b1');

    await assert.rejects(
      () => bot.control('b1', 'pause', {}),
      error => error instanceof AppError && error.code === 'BOT_UNAVAILABLE'
    );
    assert.equal(seen.posts, 1, '控制类 POST 不应重试');

    await bot.control('b1', 'queue-delete', { index: 0 });
    assert.equal(seen.deletes, 1);

    const serialized = JSON.stringify({ health, bots, queue });
    assert.equal(serialized.includes(KEY), false);
  } finally {
    bot.close();
    controller.abort();
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
  }
});
