# WebSpeak × TSMusicBot WebUI（入口）

纯入口插件：在 WebSpeak 面板里嵌入你**已经部署好**的 [TSMusicBot](https://github.com/ZHANGTIANYAO1/teamspeak-music-bot) 站点。默认打开 `https://music.oldb.top`。

- 不再内嵌官方 Vue WebUI，也不再提供 REST/SSE 代理
- 不需要 `apiKey` / `baseUrl`；登录与权限由部署站自己处理
- 许可证：MIT，全文见 [LICENSE](LICENSE)；包内 `client/LICENSE.txt` 保留同一文本

## 构建

Node ≥ 22。运行时与打包零 npm 依赖。

```sh
npm run build          # 打包 client/ -> packages/webspeak-tsmb.wplugin
npm test               # node --test
npm run verify         # build + test + scripts/check.mjs
```

## 发布（两个提交）

`plugin.json` 的 `package.ref` 必须指向已存在且包含 `.wplugin` 的历史提交，因此不能把包和元数据放进同一个提交。

```sh
npm run build && npm test && npm run verify
git add -A && git commit -m "feat: thin entry plugin that opens deployed TSMusicBot site"
SHA=$(git rev-parse HEAD)
npm run metadata -- "$SHA"
node scripts/check.mjs --require-metadata
git add plugin.json && git commit -m "build: pin distribution metadata to verified package commit"
git push origin main
```

首次上架需在分发目录 `https://github.com/Huddle-Up-Forge/webspeak-plugin` 的 `index.json` 追加一条并开 PR。**纯版本更新只需更新本仓库默认分支的 `plugin.json`，无需新目录 PR。**

## 配置

只填公开配置 `webUiUrl`（你的公网 WebUI）。示例见 [config.example.json](config.example.json)。

- 不要填 `127.0.0.1`，浏览器打不开它
- 不填则默认 `https://music.oldb.top`
- 若站点或 CDN 禁止被 iframe 嵌入（`X-Frame-Options` / CSP `frame-ancestors`），用面板右下角「在新标签页打开」

## 验证边界

`npm test` 覆盖打包契约、`safeHttpUrl` 行为与入口页内容。**它不是浏览器级 E2E**：iframe 嵌入、主题与弹窗拦截需在真实 WebSpeak 实例中验证。
