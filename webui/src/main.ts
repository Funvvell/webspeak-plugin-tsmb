import { createApp } from 'vue';
import { createPinia } from 'pinia';
import axios from 'axios';
import App from './App.vue';
import router from './router/index.js';
import { installApiClient } from './api/http.js';
import './styles/global.scss';
import './styles/mobile.scss';
import { applyDocumentTheme, readThemePreference, resolveTheme } from './styles/theme.js';

applyDocumentTheme(resolveTheme(readThemePreference()));

declare global {
  interface Window {
    __WS_SERVER_URL__?: string;
    webspeak?: {
      ready: Promise<any>;
      onContextChange?: (fn: (ctx: any) => void) => void;
    };
  }
}

let currentServerUrl = '';

async function start(ctx: any) {
  currentServerUrl = String(ctx?.serverUrl || '').replace(/\/+$/, '');
  window.__WS_SERVER_URL__ = currentServerUrl;
  // axios 的调用点全部是相对 /api/...；统一前置到宿主下发的（含临时凭证的）后端根。
  axios.defaults.baseURL = currentServerUrl;
  axios.defaults.withCredentials = false;
  installApiClient();

  const app = createApp(App);
  app.use(createPinia());
  app.use(router);
  await router.isReady().catch(() => {});
  app.mount('#app');

  // 会话上下文更新时（如切频道）刷新后端根，不重载页面。
  window.webspeak?.onContextChange?.((next: any) => {
    const url = String(next?.serverUrl || '').replace(/\/+$/, '');
    if (url && url !== currentServerUrl) {
      currentServerUrl = url;
      window.__WS_SERVER_URL__ = url;
      axios.defaults.baseURL = url;
      // SSE 长连接仍指向旧凭证，必须重连。
      window.dispatchEvent(new Event('webspeak-server-url-change'));
    }
  });
}

const ready = window.webspeak?.ready ?? Promise.resolve(null);
ready.then(start).catch(() => start(null));
