// 从仓库内 webui/ 源码重建 client/（整页移植的 Vue WebUI 构建产物）。
// 仅改动前端时需要执行；npm run build / CI 不依赖它，保持零安装、可复现。
import { cp, mkdir, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webui = path.join(root, 'webui');
const dist = path.join(webui, 'dist');
const client = path.join(root, 'client');

execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: webui, stdio: 'inherit', shell: process.platform === 'win32' });
execFileSync('npx', ['vite', 'build'], { cwd: webui, stdio: 'inherit', shell: process.platform === 'win32' });
await mkdir(dist, { recursive: true });
await cp(path.join(root, 'LICENSE'), path.join(dist, 'LICENSE.txt'));
await rm(client, { recursive: true, force: true });
await cp(dist, client, { recursive: true });
console.log('WebUI rebuilt into client/. Run npm run build to refresh the .wplugin package.');
