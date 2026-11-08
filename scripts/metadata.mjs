// 生成固定发布元数据。用法：npm run metadata -- <40位提交SHA>
// ref 必须指向「源码 + .wplugin」那第一个提交，避免自引用与未来提交。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ref = process.argv[2];
assert.match(ref ?? '', /^[a-f0-9]{40}$/, 'Provide the full immutable package commit SHA');

const settings = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
const file = settings.webspeakPlugin.packagePath;
assert.match(file, /^packages\/[a-z0-9.-]+\.wplugin$/);

const commit = execFileSync('git', ['rev-parse', '--verify', ref + '^{commit}'], {
  cwd: root, encoding: 'utf8'
}).trim();
const committed = execFileSync('git', ['show', commit + ':' + file], {
  cwd: root, maxBuffer: 50 * 1024 * 1024
});
const current = await readFile(path.join(root, file));
assert.deepEqual(current, committed, 'Build and commit the package before generating metadata');
assert.deepEqual(JSON.parse(current).manifest, manifest);

const metadata = {
  manifest,
  package: {
    ref: commit,
    path: file,
    sha256: createHash('sha256').update(committed).digest('hex')
  }
};
await writeFile(path.join(root, 'plugin.json'), JSON.stringify(metadata, null, 2) + '\n');
console.log('Pinned metadata generated for ' + manifest.id + ' at ' + commit);
