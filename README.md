# WebSpeak × TSMusicBot WebUI

把 [TSMusicBot](https://github.com/ZHANGTIANYAO1/teamspeak-music-bot) 官方 Vue WebUI 整页移植到 WebSpeak 独立源的功能应用（API v2）。插件后端是透明 REST 代理 + SSE 事件桥，音乐机器人本身零改动。

- 上游固定提交：`17008ae52e10722c1a4948873d0b3d9a5e4733e0`（MIT）
- 许可证：MIT，全文见 [LICENSE](LICENSE)；包内 `client/LICENSE.txt` 保留同一文本
- 第三方归属：WebUI 源码来自 TSMusicBot，构建产物位于 `client/`，改造后的源码位于 `webui/`

## 前端改造

`webui/` 是上游 `web/` 的副本，改了 6 处以适配 WebSpeak 独立源：`base:'./'` 与 `target:'esnext'`、资源改相对路径、从 `window.webspeak.ready` 取 `serverUrl` 并设 `axios.defaults.baseURL`、fetch 统一前置 `serverUrl` 且 `credentials:'omit'`、路由改 hash 模式、`/ws` 改为 SSE `/events`。

## 构建

Node ≥ 22。运行时与打包零 npm 依赖；只有重建前端才需要安装构建依赖。

```sh
npm run build          # 打包 client/ + server/ -> packages/webspeak-tsmb.wplugin
npm test               # node --test
npm run verify         # build + test + scripts/check.mjs
npm run build:webui    # 可选：从 webui/ 重建 client/（会 npm ci + vite build）
```

改过 `webui/` 后必须依次执行 `npm run build:webui` → `npm run build`，然后重走发布流程（包字节变了，SHA-256 与固定提交都要更新）。

## 发布（两个提交）

`plugin.json` 的 `package.ref` 必须指向已存在且包含 `.wplugin` 的历史提交，因此不能把包和元数据放进同一个提交。

```sh
npm run build && npm test && npm run verify
git add -A && git commit -m "feat: add standalone API v2 TSMusicBot WebUI application"
SHA=$(git rev-parse HEAD)
npm run metadata -- "$SHA"
node scripts/check.mjs --require-metadata
git add plugin.json && git commit -m "build: pin distribution metadata to verified package commit"
git push origin main
```

随后在分发目录 `https://github.com/Huddle-Up-Forge/webspeak-plugin` 的 `index.json` 追加一条并开 PR：

```json
{ "id": "community.webspeak-tsmb", "repository": "https://github.com/OWNER/REPO", "metadataPath": "plugin.json" }
```

纯版本更新只需更新本仓库默认分支的 `plugin.json`，无需新目录 PR。

## 配置

管理页字段方向与 `activate()` 参数相反：**`serverConfig` 是私密配置**（`baseUrl` + `apiKey`），`config` 是公开配置。示例见 [config.example.json](config.example.json)。

为避免把服务端 Key 的管理能力下放给所有 WebSpeak 用户，代理拒绝 `/api/keys`、`/api/users`、`/api/audit`、`/api/auth/*`、`/api/spotify/*`、session 写操作、本地音频上传、`/api/bot` 写管理，以及配置类写端点。这些请到机器人原 WebUI 操作。

## 验证边界

`npm test` 使用 mock 机器人与假的宿主上下文，覆盖伪会话、透明代理、管理面拦截、SSE 事件、只读策略与错误映射。**它不是浏览器级 E2E**：iframe 加载、hash 路由、封面 CDN、SSE 重连、明暗主题与窄屏需在真实 WebSpeak 实例中验证。WebUI 使用自带的 `theme.ts`，不跟随宿主 `context.theme`。
