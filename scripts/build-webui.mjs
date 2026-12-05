// 从仓库内 webui/ 源码重建 client/ 里的 Vite 产物。
// client/index.html 是 WebSpeak 引导壳，不是 Vite 的 index，重建后只更新其中的资源哈希。
// npm run build / CI 不依赖本脚本。改过 webui/ 后若要发布，必须重走两个提交，且包哈希会变。
import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webui = path.join(root, 'webui');
const dist = path.join(webui, 'dist');
const client = path.join(root, 'client');
const shellPath = path.join(client, 'index.html');

const shell = await readFile(shellPath, 'utf8');
execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: webui, stdio: 'inherit', shell: process.platform === 'win32' });
execFileSync('npx', ['vite', 'build'], { cwd: webui, stdio: 'inherit', shell: process.platform === 'win32' });
await cp(path.join(root, 'LICENSE'), path.join(dist, 'LICENSE.txt'));
await rm(client, { recursive: true, force: true });
await cp(dist, client, { recursive: true });

const builtIndex = await readFile(path.join(dist, 'index.html'), 'utf8');
const js = builtIndex.match(/src="(\.\/assets\/[^"]+\.js)"/);
const css = builtIndex.match(/href="(\.\/assets\/[^"]+\.css)"/);
if (!js || !css) throw new Error('Vite index.html 中找不到入口 js/css');
const next = shell
  .replace(/const VUE_ENTRY = '[^']*'/, `const VUE_ENTRY = '${js[1]}'`)
  .replace(/const VUE_STYLE = '[^']*'/, `const VUE_STYLE = '${css[1]}'`)
  .replace(/rel="modulepreload" href="[^"]+"/, `rel="modulepreload" href="${js[1]}"`)
  .replace(/rel="preload" href="[^"]+" as="style"/, `rel="preload" href="${css[1]}" as="style"`);
if (!next.includes(js[1]) || !next.includes(css[1])) throw new Error('未能写回引导壳中的资源路径');
if (next.split(js[1]).length - 1 < 2 || next.split(css[1]).length - 1 < 2) {
  throw new Error('引导壳应同时包含 head 预加载与 VUE_* 常量');
}
await writeFile(shellPath, next);
await cp(path.join(root, 'LICENSE'), path.join(client, 'LICENSE.txt'));
console.log('WebUI rebuilt into client/. Shell assets: ' + js[1] + ' ' + css[1]);
console.log('Run npm run build to refresh the .wplugin package.');
