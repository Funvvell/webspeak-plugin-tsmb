import { ref, onUnmounted } from 'vue';
import { usePlayerStore } from '../stores/player.js';

declare global {
  interface Window { __WS_SERVER_URL__?: string; }
}

/**
 * WebSpeak 版：机器人 /ws 只接受浏览器 session（不支持 API Key），
 * 因此改由插件后端的 SSE /events 推送同名事件，保持上层 store 逻辑不变。
 */
export function useWebSocket() {
  const connected = ref(false);
  let source: EventSource | null = null;

  function handle(type: string, data: any) {
    const store = usePlayerStore();
    switch (type) {
      case 'init':
        for (const bot of (data.bots || [])) store.updateBotStatus(bot.id, bot);
        break;
      case 'stateChange':
        store.updateBotStatus(data.botId, data.status);
        if (data.queue) store.setQueue(data.botId, data.queue);
        else store.fetchQueueForBot(data.botId);
        break;
      case 'botConnected':
        store.updateBotStatus(data.botId, data.status);
        break;
      case 'botDisconnected':
        if (data.status) {
          store.updateBotStatus(data.botId, data.status);
        } else {
          const existing = store.bots.find((b: any) => b.id === data.botId);
          if (existing) {
            store.updateBotStatus(data.botId, {
              ...existing, connected: false, playing: false, paused: false, currentSong: null,
            });
          }
        }
        break;
      case 'botRemoved':
        store.removeBotStatus(data.botId);
        if (store.activeBotId === data.botId) store.activeBotId = store.bots[0]?.id ?? null;
        break;
    }
  }

  function connect() {
    const base = window.__WS_SERVER_URL__ || '';
    if (!base) return;
    source = new EventSource(base + '/events');
    source.onopen = () => { connected.value = true; };
    source.onerror = () => { connected.value = false; };
    for (const type of ['init', 'stateChange', 'botConnected', 'botDisconnected', 'botRemoved']) {
      source.addEventListener(type, (event: MessageEvent) => {
        try { handle(type, JSON.parse(event.data)); } catch { /* ignore */ }
      });
    }
  }

  function disconnect() { source?.close(); source = null; connected.value = false; }

  // 宿主会话上下文变化时 serverUrl（含临时凭证）会变，重连 SSE。
  const onServerUrlChange = () => { disconnect(); connect(); };
  window.addEventListener('webspeak-server-url-change', onServerUrlChange);
  onUnmounted(() => {
    window.removeEventListener('webspeak-server-url-change', onServerUrlChange);
    disconnect();
  });
  return { connected, connect, disconnect };
}
