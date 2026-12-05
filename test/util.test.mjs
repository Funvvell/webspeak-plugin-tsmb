import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  redact, cleanSong, clampInt, assertPublicUrl, fetchWithLimit, AppError
} from '../server/util.mjs';

const KEY = 'tsm' + 'b_' + 'B'.repeat(40);

test('redact 剥离凭据字段与长串 Key', () => {
  const out = redact({ apiKey: KEY, baseUrl: 'http://x', nested: { text: 'Bearer ' + KEY } });
  assert.equal(out.apiKey, '[REDACTED]');
  assert.equal(out.baseUrl, '[REDACTED]');
  assert.equal(out.nested.text.includes(KEY), false);
});

test('cleanSong 只保留白名单字段', () => {
  const song = cleanSong({
    id: 's1', name: 'Song', artist: 'A', album: 'B', duration: 200,
    coverUrl: 'https://x/c.jpg', platform: 'netease', requestedBy: 'u',
    evil: 'should-not-pass', url: 'internal-secret'
  });
  assert.deepEqual(Object.keys(song).sort(),
    ['album', 'artist', 'coverUrl', 'duration', 'id', 'name', 'platform', 'requestedBy'].sort());
  assert.equal('evil' in song, false);
  assert.equal('url' in song, false);
  assert.equal(cleanSong(null), null);
  assert.equal(cleanSong({}), null);
});

test('clampInt 边界', () => {
  assert.equal(clampInt('42', 0, 100, 7), 42);
  assert.equal(clampInt('999', 0, 100, 7), 100);
  assert.equal(clampInt(undefined, 0, 100, 7), 7);
  assert.equal(clampInt('abc', 0, 100, 7), 7);
});

test('assertPublicUrl 拒绝私网、非 http、相对 URL 与凭据', async () => {
  await assert.rejects(() => assertPublicUrl('http://127.0.0.1/x'), /HOST_NOT_ALLOWED|INVALID_ARGUMENT/);
  await assert.rejects(() => assertPublicUrl('http://169.254.169.254/latest'), /HOST_NOT_ALLOWED/);
  await assert.rejects(() => assertPublicUrl('http://10.1.2.3/'), /HOST_NOT_ALLOWED/);
  await assert.rejects(() => assertPublicUrl('file:///etc/passwd'), /INVALID_ARGUMENT/);
  await assert.rejects(() => assertPublicUrl('/relative'), /INVALID_ARGUMENT/);
  await assert.rejects(() => assertPublicUrl('https://u:p@example.com/a'), /INVALID_ARGUMENT/);
  await assert.rejects(() => assertPublicUrl('http://example.com:8080/a'), /INVALID_ARGUMENT/);
});

test('assertPublicUrl 域名白名单生效', async () => {
  await assert.rejects(
    () => assertPublicUrl('https://evil.example.net/a.jpg', { allowedHosts: ['p1.music.126.net'] }),
    /HOST_NOT_ALLOWED/
  );
});

test('fetchWithLimit 截断超长响应并支持超时', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/big') { res.writeHead(200); res.end('x'.repeat(4096)); return; }
    if (req.url === '/slow') { setTimeout(() => { res.writeHead(200); res.end('{}'); }, 500); return; }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = 'http://127.0.0.1:' + port;
  try {
    const okRes = await fetchWithLimit(base + '/ok', { maxBytes: 1024 });
    assert.equal(okRes.status, 200);
    assert.deepEqual(JSON.parse(okRes.body.toString('utf8')), { ok: true });
    await assert.rejects(
      () => fetchWithLimit(base + '/big', { maxBytes: 1024 }),
      error => error instanceof AppError && error.code === 'RESPONSE_TOO_LARGE'
    );
    await assert.rejects(
      () => fetchWithLimit(base + '/slow', { timeoutMs: 60, maxBytes: 1024 }),
      error => error instanceof AppError && error.code === 'UPSTREAM_TIMEOUT'
    );
  } finally {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
  }
});
