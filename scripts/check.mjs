// 发布态校验：包契约 + 源码逐字节对照 + 可复现构建 + 固定元数据。
// 用法：node scripts/check.mjs [--require-metadata]
import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const settings = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
const packageFile = path.join(root, settings.webspeakPlugin.packagePath);
const bytes = await readFile(packageFile);
const pack = JSON.parse(bytes);
const requireMetadata = process.argv.includes('--require-metadata');

assert.equal(manifest.apiVersion, 2);
assert.equal(manifest.permissions, undefined, 'API v2 禁止 permissions 字段');
assert.equal(manifest.version, settings.version, 'manifest.version 与 package.json.version 必须一致');
assert.equal(manifest.server, undefined, '入口版不应声明 server');
assert.deepEqual(pack.manifest, manifest, '包内 manifest 与根目录不一致');
assert.ok(pack.files[manifest.client.entry], '缺少前端入口');
assert.equal(pack.files[manifest.client.entry].encoding, 'utf8');
assert.ok(!Object.keys(pack.files).some(name => name.startsWith('server/')), '入口版包内不应含 server/');

const TEXT = /\.(mjs|js|css|html|json|txt|svg|webmanifest)$/i;
let compared = 0;
for (const [name, file] of Object.entries(pack.files)) {
  assert.match(name, /^client\//, name);
  assert.ok(!name.split('/').some(part => part === '' || part === '.' || part === '..'), name);
  assert.ok(['utf8', 'base64'].includes(file.encoding), name);
  assert.equal(typeof file.data, 'string', name);
  if (file.encoding === 'base64') assert.match(file.data, /^[A-Za-z0-9+/]*={0,2}$/, name);

  const stored = file.encoding === 'utf8'
    ? Buffer.from(file.data, 'utf8')
    : Buffer.from(file.data, 'base64');

  const sourceFile = name === 'client/LICENSE.txt'
    ? path.join(root, 'LICENSE')
    : path.join(root, name);
  const source = await readFile(sourceFile);
  const expected = TEXT.test(name)
    ? Buffer.from(source.toString('utf8').replace(/\r\n/g, '\n'))
    : source;
  assert.deepEqual(stored, expected, name + ' 与源码不一致');
  compared += 1;
}

// 可复现构建：重新打包后必须与提交的包逐字节一致。
const temp = path.join(os.tmpdir(), 'webspeak-tsmb-check-' + process.pid + '.wplugin');
try {
  execFileSync(process.execPath, [path.join(root, 'build.mjs'), root, temp], { stdio: 'pipe' });
  assert.deepEqual(await readFile(temp), bytes, '构建不可复现：包与源码重建结果不一致');
} finally {
  await rm(temp, { force: true });
}

assert.ok(bytes.length <= 48 * 1024 * 1024, '包超过 48 MiB');
assert.ok(Object.keys(pack.files).length <= 4096, '文件数超过 4096');
assert.equal(/tsm[A-Za-z0-9]*_[A-Za-z0-9_-]{20,}/.test(bytes.toString('utf8')), false, '包体含疑似真实凭据');

try {
  const metadata = JSON.parse(await readFile(path.join(root, 'plugin.json'), 'utf8'));
  const sha = createHash('sha256').update(bytes).digest('hex');
  const matches =
    JSON.stringify(metadata.manifest) === JSON.stringify(manifest) &&
    metadata.package?.path === settings.webspeakPlugin.packagePath &&
    /^[a-f0-9]{40}$/.test(metadata.package?.ref ?? '') &&
    metadata.package?.sha256 === sha;
  if (matches) {
    console.log('Package and pinned distribution metadata verified.');
  } else if (requireMetadata) {
    assert.deepEqual(metadata.manifest, manifest);
    assert.equal(metadata.package.path, settings.webspeakPlugin.packagePath);
    assert.match(metadata.package.ref, /^[a-f0-9]{40}$/);
    assert.equal(metadata.package.sha256, sha);
  } else {
    console.log('Package verified; distribution metadata is stale or not yet pinned for this version.');
  }
} catch (error) {
  if (error.code !== 'ENOENT' || requireMetadata) throw error;
  console.log('Package verified; distribution metadata has not been generated yet.');
}

console.log('  files      : ' + Object.keys(pack.files).length + ' (source-compared ' + compared + ')');
console.log('  bytes      : ' + bytes.length);
console.log('  sha256     : ' + createHash('sha256').update(bytes).digest('hex'));