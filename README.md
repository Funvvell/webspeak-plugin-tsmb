# WebSpeak × TSMusicBot WebUI

把 [TSMusicBot](https://github.com/ZHANGTIANYAO1/teamspeak-music-bot) 官方 Vue WebUI 整页放进 WebSpeak 独立源（API v2）。插件后端是透明 REST 代理 + SSE 事件桥；没有合法 API Key 时只显示配置引导，不崩溃。

- 版本：**0.2.5**（保留 0.2.4 的 `createWebHashHistory`、引导壳预加载、3 秒状态超时和挂载前启动画面。新增公开配置 `powerPolicy`（`everyone` / `host` / `readonly`，默认 `host`），只放行 `POST /api/bot/:id/start` 与 `POST /api/bot/:id/stop`；其它 `/api/bot` 写操作仍拦截）
- 内嵌官方 WebUI：**v1.16.2**（`20283aa6a74eed525cf9ccad818bb8c5b5a5749c`，MIT）
- 许可证：MIT，全文见 [LICENSE](LICENSE)；包内 `client/LICENSE.txt` 是同一文本
- `client/assets/` 是该版本的构建产物；`client/index.html` 是 WebSpeak 引导壳（未配置时说明如何填写；已配置时并行预加载 Vue，挂载前保留启动画面）
- `webui/` 是官方 `web/` 的副本，并改了 5 处以适配 WebSpeak：`main.ts`、`api/http.ts`、`composables/useWebSocket.ts`、`router/index.ts`（`createWebHashHistory`）、`vite.config.ts`（`base: './'`、`target: 'esnext'`）
- `server/` 在缺少或格式不对的 `apiKey` 时进入待配置模式；配好后代理 `/api/*`，并用 SSE `/events` 代替机器人的 `/ws`

## 构建

Node ≥ 22。运行时与打包零 npm 依赖；只有重建前端才需要安装构建依赖。

```sh
npm run build          # 打包 client/ + server/ -> packages/webspeak-tsmb.wplugin
npm test               # test/*.test.mjs
npm run verify         # build + test + scripts/check.mjs
npm run build:webui    # 可选：从 webui/ 重建 client/assets，并改写引导壳里的资源哈希
```

改过 `webui/` 后必须依次执行 `npm run build:webui` → `npm run build`，然后重走发布流程（包字节变了，SHA-256 与固定提交都要更新）。

## 发布（两个提交）

`plugin.json` 的 `package.ref` 必须指向已存在且包含 `.wplugin` 的历史提交，因此不能把包和元数据放进同一个提交。

```sh
npm run build && npm test && npm run verify
git add -A && git commit -m "feat: bundle TSMusicBot v1.16.2 WebUI"
SHA=$(git rev-parse HEAD)
npm run metadata -- "$SHA"
node scripts/check.mjs --require-metadata
git add plugin.json && git commit -m "build: pin distribution metadata to verified package commit"
git push origin main
```

首次上架需在分发目录 `https://github.com/Huddle-Up-Forge/webspeak-plugin` 的 `index.json` 追加一条并开 PR。**纯版本更新只需更新本仓库默认分支的 `plugin.json`，无需新目录 PR。**

## 配置

管理页字段方向与 `activate()` 参数相反：**`serverConfig` 是私密配置**（`apiKey` + 可选 `baseUrl`），`config` 是公开配置。示例见 [config.example.json](config.example.json)。

- `apiKey`：必填才会离开引导页。格式是 `tsmb_` 后至少 20 位字母、数字、下划线或短横线。缺失或格式不对时插件保持启用，前端停在引导页
- `baseUrl`：插件进程访问 TSMusicBot 的地址，默认 `http://127.0.0.1:3000`。不要填给浏览器；用户浏览器不直接访问它
- 公开配置可选 `botId`、`controlPolicy`（`everyone` / `host` / `readonly`）、`powerPolicy`（`everyone` / `host` / `readonly`，默认 `host`，控制连线/断线）、`webUiUrl`、`pollIntervalMs`、`searchLimit` 等

为避免把服务端 Key 的管理能力下放给所有 WebSpeak 用户，代理拒绝 `/api/keys`、`/api/users`、`/api/audit`、`/api/auth/*`、`/api/spotify/*`、session 登录/改密等写操作、本地音频上传，以及除连线/断线以外的 `/api/bot` 写管理。连线/断线仅 `POST /api/bot/:id/start` 与 `POST /api/bot/:id/stop`，由 `powerPolicy` 控制（默认仅主持人）。其余管理请到机器人原 WebUI 操作。

## 验证边界

`npm test` 使用 mock 机器人与假的宿主上下文，覆盖伪会话、透明代理、管理面拦截、SSE 事件、只读策略、未配置引导与错误映射。**它不是浏览器级 E2E**：iframe 加载、封面 CDN、SSE 重连、明暗主题与窄屏需在真实 WebSpeak 实例中验证。WebUI 使用自带的 `theme.ts`，不跟随宿主 `context.theme`；引导壳会跟随宿主主题。
