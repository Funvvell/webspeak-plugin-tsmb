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
    assert.equal(pkg.manifest.version, '0.2.2');
    assert.equal('permissions' in pkg.manifest, false);
    assert.equal(pkg.manifest.id, 'community.webspeak-tsmb');
    assert.equal(pkg.manifest.server.entry, 'server/main.mjs');
    assert.equal(pkg.files[pkg.manifest.client.entry].encoding, 'utf8');
    assert.equal(pkg.files[pkg.manifest.server.entry].encoding, 'utf8');
    assert.equal(
      createHash('sha256').update(raw).digest('hex'),
      'c9098f7f5d9063e2ca1dc00354e3992a4f56ed5968f7b40ca712b36a34b5d052'
    );
    assert.ok(Object.keys(pkg.files).every(k => /^(client|server)\//.test(k)));
    assert.ok(Object.keys(pkg.files).length >= 10);
    assert.ok(Buffer.byteLength(raw) < 48 * 1024 * 1024);
    assert.equal(/tsm[A-Za-z0-9]*_[A-Za-z0-9_-]{20,}/.test(raw), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
