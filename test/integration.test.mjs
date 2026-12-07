import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import activate from '../server/main.mjs';

const KEY = 'tsm' + 'b_' + 'F'.repeat(40);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function makeReq(method, url, { webspeak, body } = {}) {
  const req = new Readable({ read() {} });
  req.method = method;
  req.url = url;
  req.headers = { 'content-type': 'application/json' };
  if (webspeak) req.webspeak = webspeak;
  if (body !== undefined) req.push(typeof body === 'string' ? body : JSON.stringify(body));
  req.push(null);
  return req;
}
function makeRes() {
  const res = new EventEmitter();
  res.headersSent = false;
  res.writableEnded = false;
  res.destroyed = false;
  res.writableLength = 0;
  res.chunks = [];
  res.writeHead = function (status, headers) {
    this.statusCode = status; this.headers = headers; this.headersSent = true; return this;
  };
  res.flushHeaders = function () { this.headersSent = true; };
  res.write = function (chunk) {
    this.chunks.push(Buffer.isBuffer(chunk) ? chunk.toString() : String(chunk));
    return true;
  };
  res.end = function (chunk) {
    if (chunk !== undefined) this.chunks.push(Buffer.isBuffer(chunk) ? chunk.toString() : String(chunk));
    this.writableEnded = true;
    this.emit('close');
    return this;
  };
  res.destroy = function () { this.destroyed = true; return this; };
  return res;
}
const ctx = (id = 'u1', scope = 's1') => ({
  apiVersion: 2, appId: 'app-' + id,
  self: { id, nickname: 'User ' + id },
  scope: { type: 'server', key: scope },
  connection: { target: 'ts.example.com:9987', channelId: '5', members: [] }
});
const body = res => JSON.parse(res.chunks.join(''));
const text = res => res.chunks.join('');

async function withPlugin(publicConfig, fn) {
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      seen.push({
        method: req.method, url: req.url,
        auth: req.headers.authorization || '',
        cookie: req.headers.cookie || '',
        contentType: req.headers['content-type'] || '',
        body: Buffer.concat(chunks).toString('utf8')
      });
      res.setHeader('content-type', 'application/json');
      const send = (value, status = 200) => { res.writeHead(status); res.end(JSON.stringify(value)); };
      if (req.headers.authorization !== 'Bearer ' + KEY) return send({ error: 'invalid api key' }, 401);
      if (req.url === '/api/health') return send({ status: 'ok' });
      if (req.url === '/api/force-unauthorized') return send({ error: 'invalid api key' }, 401);
      if (req.url === '/api/force-redirect') { res.writeHead(302, { location: '/login' }); res.end(); return; }
      if (req.url === '/api/bot') return send({ bots: [{ id: 'b1', name: '测试 Bot', connected: true }] });
      if (req.url.startsWith('/api/player/b1/queue')) return send({
        status: {
          id: 'b1', name: '测试 Bot', connected: true, playing: true, paused: false,
          currentSong: { id: 's1', name: 'Song One', duration: 200, platform: 'netease' },
          queueSize: 1, volume: 75, playMode: 'seq', elapsed: 10
        },
        queue: [{ id: 's1', name: 'Song One' }]
      });
      if (req.url.startsWith('/api/player/')) return send({ message: 'ok', ok: true });
      if (req.url.startsWith('/api/music/search')) return send({ songs: [{ id: 's1', name: 'Song One' }], albums: [], playlists: [] });
      return send({ echo: req.url });
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'webspeak-tsmb-'));
  const controller = new AbortController();
  const events = new EventEmitter();
  const plugin = await activate({
    dataDir,
    config: {
      baseUrl: 'http://127.0.0.1:' + port, apiKey: KEY,
      requestTimeoutMs: 2000, maxResponseBytes: 1 << 20, coverAllowedHosts: []
    },
    publicConfig: { pollIntervalMs: 40, ...publicConfig },
    events, signal: controller.signal, log: () => {}
  });
  const call = (method, url, payload, context) => {
    const res = makeRes();
    const req = makeReq(method, url, { webspeak: context || ctx(), body: payload });
    return plugin.handle(req, res).then(() => res);
  };
  const stream = () => {
    const res = makeRes();
    const req = makeReq('GET', '/events', { webspeak: ctx('u2', 's1') });
    return plugin.handle(req, res).then(() => res);
  };
  try {
    await fn({ call, stream, seen });
  } finally {
    await plugin.stop();
    controller.abort();
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  }
}

test('伪会话让 WebUI 登录守卫通过，且不接触机器人账号体系', async () => {
  await withPlugin({}, async ({ call, seen }) => {
    const setup = await call('GET', '/api/session/needs-setup');
    assert.equal(setup.statusCode, 200);
    assert.deepEqual(body(setup), { needsSetup: false, guestAllowed: false });
    const me = await call('GET', '/api/session/me');
    const user = body(me);
    assert.equal(user.role, 'member');
    assert.deepEqual(user.capabilities, ['player.control', 'player.queue']);
    assert.equal(user.bots, 'all');
    assert.equal(seen.length, 0, '伪会话不应打到机器人');
  });
});

test('透明代理：路径/方法/请求体/Bearer 透传，响应原样回写，不转发 Cookie', async () => {
  await withPlugin({}, async ({ call, seen }) => {
    const queue = await call('GET', '/api/player/b1/queue');
    assert.equal(queue.statusCode, 200);
    assert.equal(body(queue).status.id, 'b1');
    const search = await call('GET', '/api/music/search?q=Song&limit=20');
    assert.equal(body(search).songs[0].name, 'Song One');
    const pause = await call('POST', '/api/player/b1/pause', {});
    assert.equal(pause.statusCode, 200);
    const vol = await call('POST', '/api/player/b1/volume', { volume: 60 });
    assert.equal(vol.statusCode, 200);

    const post = seen.find(s => s.url === '/api/player/b1/volume');
    assert.equal(post.method, 'POST');
    assert.deepEqual(JSON.parse(post.body), { volume: 60 });
    assert.ok(seen.every(s => s.auth === 'Bearer ' + KEY));
    assert.ok(seen.every(s => s.cookie === ''), '不得转发浏览器 Cookie');
    for (const res of [queue, search, pause, vol]) assert.equal(text(res).includes(KEY), false);
  });
});

test('管理面与上传被拦截，BOT 写管理被拦截，只读 GET 放行', async () => {
  await withPlugin({}, async ({ call, seen }) => {
    for (const path of ['/api/keys', '/api/users', '/api/audit', '/api/auth/qrcode', '/api/music/local/upload', '/api/session/logout']) {
      const res = await call('GET', path);
      assert.equal(res.statusCode, 403, path);
      assert.equal(body(res).error.code, 'FORBIDDEN');
    }
    const createBot = await call('POST', '/api/bot', { name: 'x' });
    assert.equal(createBot.statusCode, 403);
    const listBots = await call('GET', '/api/bot');
    assert.equal(listBots.statusCode, 200);
    assert.equal(body(listBots).bots[0].id, 'b1');
    assert.ok(seen.every(s => s.url !== '/api/keys'));
  });
});

test('SSE /events 提供 init 并在轮询后推送 stateChange', async () => {
  await withPlugin({}, async ({ stream }) => {
    const res = await stream();
    assert.equal(res.headers['content-type'].startsWith('text/event-stream'), true);
    assert.match(text(res), /event: init/);
    await sleep(140);
    assert.match(text(res), /event: stateChange/);
    assert.match(text(res), /"botId":"b1"/);
    assert.equal(text(res).includes(KEY), false);
  });
});

test('powerPolicy 只放行 start/stop，其它 bot 写操作仍拦截', async () => {
  await withPlugin({}, async ({ call, seen }) => {
    const start = await call('POST', '/api/bot/b1/start', {});
    assert.equal(start.statusCode, 200);
    const stop = await call('POST', '/api/bot/b1/stop', {});
    assert.equal(stop.statusCode, 200);
    const config = await call('POST', '/api/bot/b1/config', { x: 1 });
    assert.equal(config.statusCode, 403);
    assert.equal(body(config).error.code, 'FORBIDDEN');
    const remove = await call('DELETE', '/api/bot/b1');
    assert.equal(remove.statusCode, 403);
    assert.equal(body(remove).error.code, 'FORBIDDEN');
    const stranger = await call('POST', '/api/bot/b1/start', {}, ctx('u2'));
    assert.equal(stranger.statusCode, 403);
    assert.equal(body(stranger).error.code, 'POLICY_DENIED');
    assert.ok(seen.some(item => item.method === 'POST' && item.url === '/api/bot/b1/start'));
    assert.ok(seen.every(item => item.url !== '/api/bot/b1/config' && item.url !== '/api/bot/b1'));
  });
});

test('powerPolicy=readonly 拒绝连线，powerPolicy=everyone 允许非主持人', async () => {
  await withPlugin({ powerPolicy: 'readonly' }, async ({ call }) => {
    const start = await call('POST', '/api/bot/b1/start', {});
    assert.equal(start.statusCode, 403);
    assert.equal(body(start).error.code, 'READONLY');
    const pause = await call('POST', '/api/player/b1/pause', {});
    assert.equal(pause.statusCode, 200);
  });
  await withPlugin({ powerPolicy: 'everyone' }, async ({ call }) => {
    const start = await call('POST', '/api/bot/b1/start', {}, ctx('u2'));
    assert.equal(start.statusCode, 200);
  });
});

test('readonly 策略放行只读、拒绝所有写操作', async () => {
  await withPlugin({ controlPolicy: 'readonly' }, async ({ call }) => {
    const read = await call('GET', '/api/health');
    assert.equal(read.statusCode, 200);
    const write = await call('POST', '/api/player/b1/pause', {});
    assert.equal(write.statusCode, 403);
    assert.equal(body(write).error.code, 'READONLY');
  });
});

test('已配置时状态接口不回传密钥或 baseUrl', async () => {
  await withPlugin({}, async ({ call }) => {
    const res = await call('GET', '/api/webspeak/status');
    assert.equal(res.statusCode, 200);
    const status = body(res);
    assert.equal(status.configured, true);
    assert.deepEqual(status.issues, []);
    assert.equal(status.hasApiKey, true);
    assert.equal(JSON.stringify(status).includes(KEY), false);
    assert.equal('baseUrl' in status, false);
    assert.equal('apiKey' in status, false);
  });
});

test('插件错误体为 { error: { code, message } }', async () => {
  await withPlugin({}, async ({ call }) => {
    const res = await call('GET', '/api/keys');
    assert.equal(res.statusCode, 403);
    const payload = body(res);
    assert.equal(payload.error.code, 'FORBIDDEN');
    assert.equal(typeof payload.error.message, 'string');
    assert.equal('code' in payload, false);
  });
});

test('botId 选择轮询目标，代理仍透传其它机器人路径', async () => {
  await withPlugin({ botId: 'b1' }, async ({ call }) => {
    const allowed = await call('POST', '/api/player/b1/pause', {});
    assert.equal(allowed.statusCode, 200);
    const other = await call('POST', '/api/player/b2/pause', {});
    assert.equal(other.statusCode, 200);
  });
});

test('配置类写端点透传到机器人', async () => {
  await withPlugin({}, async ({ call, seen }) => {
    const profile = await call('PUT', '/api/player/b1/profile', { nicknameEnabled: true });
    assert.equal(profile.statusCode, 200);
    const quality = await call('POST', '/api/music/quality', { quality: 'high' });
    assert.equal(quality.statusCode, 200);
    assert.ok(seen.some(item => item.url === '/api/music/quality'));
  });
});

test('上游 401 原样透传', async () => {
  await withPlugin({}, async ({ call }) => {
    const res = await call('GET', '/api/force-unauthorized');
    assert.equal(res.statusCode, 401);
    assert.equal(body(res).error, 'invalid api key');
  });
});

test('上游重定向状态透传，但不转发 Location', async () => {
  await withPlugin({}, async ({ call }) => {
    const res = await call('GET', '/api/force-redirect');
    assert.equal(res.statusCode, 302);
    assert.equal(res.headers.location, undefined);
  });
});

test('未填写 API Key 时进入待配置模式，状态不含密钥', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'webspeak-tsmb-'));
  const controller = new AbortController();
  const plugin = await activate({
    dataDir,
    config: {},
    publicConfig: {},
    events: new EventEmitter(),
    signal: controller.signal,
    log: () => {}
  });
  try {
    const statusRes = makeRes();
    await plugin.handle(makeReq('GET', '/api/webspeak/status', { webspeak: ctx() }), statusRes);
    assert.equal(statusRes.statusCode, 200);
    const status = body(statusRes);
    assert.equal(status.configured, false);
    assert.deepEqual(status.issues, ['missing_api_key']);
    assert.equal(status.hasApiKey, false);
    assert.equal(status.defaultBaseUrl, 'http://127.0.0.1:3000');
    assert.equal(JSON.stringify(status).includes('apiKey'), false);

    const other = makeRes();
    await plugin.handle(makeReq('GET', '/api/health', { webspeak: ctx() }), other);
    assert.equal(other.statusCode, 503);
    assert.equal(body(other).error.code, 'UNCONFIGURED');
  } finally {
    await plugin.stop();
    controller.abort();
    await rm(dataDir, { recursive: true, force: true });
  }
});
