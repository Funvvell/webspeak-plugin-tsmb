import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

// 打包顺序与换行都参与已发布 .wplugin 的字节：client/ 与 server/ 按相对路径字典序写入。
// 文本按工作区字节原样写入（不改 CRLF）。行尾由 .gitattributes 固定，因此 CI 能复现同一 SHA-256。
const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('Usage: node build.mjs APPLICATION_DIR OUTPUT.wplugin');
const root = path.resolve(input);
const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
if (manifest.apiVersion !== 2 || manifest.permissions !== undefined) throw new Error('Application runtime v2 manifest required');
const validPath = value => typeof value === 'string' && value.length <= 500 && value.split('/').every(s => /^[A-Za-z0-9._@+~-]+$/.test(s) && !['.', '..'].includes(s) && !s.endsWith('.') && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s));
const files = Object.create(null);
let total = 0;

async function addFile(name) {
  if (!validPath(name)) throw new Error('Invalid package path: ' + name);
  const bytes = await readFile(path.join(root, name));
  total += bytes.length;
  if (bytes.length > 16 * 1024 * 1024 || total > 32 * 1024 * 1024 || Object.keys(files).length >= 4096) throw new Error('Package size limit');
  try {
    files[name] = { encoding: 'utf8', data: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
  } catch {
    files[name] = { encoding: 'base64', data: bytes.toString('base64') };
  }
}

async function collect(directory, into) {
  for (const entry of (await readdir(path.join(root, directory), { withFileTypes: true })).sort((a, b) => a.name < b.name ? -1 : 1)) {
    const name = directory + '/' + entry.name;
    if (!validPath(name) || entry.isSymbolicLink()) throw new Error('Invalid package path: ' + name);
    if (entry.isDirectory()) await collect(name, into);
    else if (entry.isFile()) into.push(name);
    else throw new Error('Only ordinary files are supported: ' + name);
  }
}

const names = [];
await collect('client', names);
if (manifest.server) await collect('server', names);
names.sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
for (const name of names) await addFile(name);
if (!validPath(manifest.client?.entry) || !manifest.client.entry.startsWith('client/') || files[manifest.client.entry]?.encoding !== 'utf8') throw new Error('Missing HTML client entry');
if (manifest.server && (!validPath(manifest.server.entry) || !manifest.server.entry.startsWith('server/') || files[manifest.server.entry]?.encoding !== 'utf8')) throw new Error('Missing bundled server entry');
const bytes = JSON.stringify({ manifest, files });
if (Buffer.byteLength(bytes) > 48 * 1024 * 1024) throw new Error('Package size limit');
await writeFile(output, bytes);
console.log(`${manifest.id} v${manifest.version} -> ${output}`);
