import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('构建产物是合规 API v2 包，且不含凭据前缀', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'webspeak-build-'));
  const out = path.join(dir, 'app.wplugin');
  try {
    execFileSync(process.execPath, ['build.mjs', '.', out], { cwd: root, stdio: 'pipe' });
    const raw = await readFile(out, 'utf8');
    const pkg = JSON.parse(raw);
    assert.equal(pkg.manifest.apiVersion, 2);
    assert.equal(pkg.manifest.version, '0.2.5');
    assert.equal('permissions' in pkg.manifest, false);
    assert.equal(pkg.manifest.id, 'community.webspeak-tsmb');
    assert.equal(pkg.manifest.server.entry, 'server/main.mjs');
    assert.equal(pkg.files[pkg.manifest.client.entry].encoding, 'utf8');
    assert.equal(pkg.files[pkg.manifest.server.entry].encoding, 'utf8');
    const shell = pkg.files[pkg.manifest.client.entry].data;
    const entryName = shell.match(/const VUE_ENTRY = '\.\/assets\/([^']+)'/)?.[1];
    assert.ok(entryName, '引导壳缺少 VUE_ENTRY');
    assert.match(shell, new RegExp(`rel="modulepreload" href="\\./assets/${entryName}"`));
    assert.match(shell, /rel="preload" href="\.\/assets\/index-[^"]+\.css" as="style"/);
    assert.match(shell, /STATUS_TIMEOUT_MS = 3000/);
    assert.match(shell, /id="boot-status"/);
    assert.match(shell, /先完成一次配置/);
    assert.match(shell, /powerPolicy/);
    assert.equal(entryName, 'index-JFXN7nKc.js');
    assert.match(shell, /index-D1GjoE7a\.css/);
    assert.match(shell, /'tsm' \+ 'b_'/);
    assert.equal(/<div id="app">\s*<\/div>/.test(shell), false);
    const bundle = pkg.files['client/assets/' + entryName].data;
    assert.match(bundle, /includes\("#"\)\|\|\(e\+="#"/);
    assert.equal(
      createHash('sha256').update(raw).digest('hex'),
      'db0e5cd822b5b8f4841225a2b303f27827abb6b06f9651e01aff45efedd0f7a6'
    );
    assert.ok(Object.keys(pkg.files).every(k => /^(client|server)\//.test(k)));
    assert.ok(Object.keys(pkg.files).length >= 10);
    assert.ok(Buffer.byteLength(raw) < 48 * 1024 * 1024);
    assert.equal(/tsm[A-Za-z0-9]*_[A-Za-z0-9_-]{20,}/.test(raw), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('路由仍是 hash history，引导壳预加载与源码一致', async () => {
  const router = await readFile(path.join(root, 'webui/src/router/index.ts'), 'utf8');
  assert.match(router, /\bcreateWebHashHistory\b/);
  assert.equal(/\bcreateWebHistory\b/.test(router), false);
  const html = await readFile(path.join(root, 'client/index.html'), 'utf8');
  const entry = html.match(/const VUE_ENTRY = '(\.\/assets\/[^']+\.js)'/)?.[1];
  const style = html.match(/const VUE_STYLE = '(\.\/assets\/[^']+\.css)'/)?.[1];
  assert.ok(entry && style);
  assert.match(html, new RegExp(`rel="modulepreload" href="${entry.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`));
  assert.match(html, new RegExp(`rel="preload" href="${style.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}" as="style"`));
});
