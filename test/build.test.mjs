import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('构建产物是合规 API v2 入口包（无 server、仅 client）', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'webspeak-build-'));
  const out = path.join(dir, 'app.wplugin');
  try {
    execFileSync(process.execPath, ['build.mjs', '.', out], { cwd: root, stdio: 'pipe' });
    const raw = await readFile(out, 'utf8');
    const pkg = JSON.parse(raw);
    assert.equal(pkg.manifest.apiVersion, 2);
    assert.equal(pkg.manifest.version, '0.3.0');
    assert.equal('permissions' in pkg.manifest, false);
    assert.equal('server' in pkg.manifest, false);
    assert.equal(pkg.manifest.id, 'community.webspeak-tsmb');
    assert.equal(pkg.files[pkg.manifest.client.entry].encoding, 'utf8');
    assert.ok(Object.keys(pkg.files).every(k => /^client\//.test(k)));
    assert.ok(!Object.keys(pkg.files).some(k => k.startsWith('server/')));
    assert.ok(pkg.files['client/index.html'].data.includes('https://music.oldb.top'));
    assert.ok(pkg.files['client/index.html'].data.includes('safeHttpUrl'));
    assert.ok(pkg.files['client/LICENSE.txt']);
    assert.ok(Object.keys(pkg.files).length >= 2);
    assert.ok(Object.keys(pkg.files).length <= 8);
    assert.ok(Buffer.byteLength(raw) < 64 * 1024);
    assert.equal(/tsm[A-Za-z0-9]*_[A-Za-z0-9_-]{20,}/.test(raw), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
