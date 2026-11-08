import { createRouter, createWebHashHistory } from 'vue-router';
import { useSession } from '../composables/useSession.js';
import { usePlayerStore } from '../stores/player.js';

// WebSpeak 插件前端位于独立源子路径，history 模式刷新会丢资源路径，改用 hash。
const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', name: 'home', component: () => import('../views/Home.vue') },
    { path: '/search', name: 'search', component: () => import('../views/Search.vue') },
    { path: '/library', name: 'library', component: () => import('../views/Library.vue') },
    { path: '/playlist/:id', name: 'playlist', component: () => import('../views/Playlist.vue'), meta: { kind: 'playlist' } },
    { path: '/album/:id', name: 'album', component: () => import('../views/Playlist.vue'), meta: { kind: 'album' } },
    { path: '/artist/:id', name: 'artist', component: () => import('../views/Artist.vue') },
    { path: '/lyrics', name: 'lyrics', component: () => import('../views/Lyrics.vue') },
    { path: '/history', name: 'history', component: () => import('../views/History.vue') },
    { path: '/saved-queues', name: 'saved-queues', component: () => import('../views/SavedQueues.vue') },
    { path: '/settings', name: 'settings', component: () => import('../views/Settings.vue') },
    { path: '/setup', name: 'setup', component: () => import('../views/Setup.vue') },
    { path: '/bot/:id', name: 'bot', component: () => import('../views/BotRedirect.vue') },
    { path: '/login', name: 'login', component: () => import('../views/Login.vue'), meta: { public: true } },
    { path: '/first-run', name: 'first-run', component: () => import('../views/FirstRunSetup.vue'), meta: { public: true } },
  ],
});

const PUBLIC_NAMES = new Set(['login', 'first-run']);

router.beforeEach(async (to) => {
  const session = useSession();
  if (!session.ready.value) await session.refresh();

  if (session.needsSetup.value && to.name !== 'first-run') return { name: 'first-run' };
  if (!session.needsSetup.value && to.name === 'first-run') return { name: 'home' };
  if (PUBLIC_NAMES.has(to.name as string)) {
    if (to.name === 'login' && session.isAuthenticated.value) return { name: 'home' };
    return true;
  }
  if (!session.isAuthenticated.value) return { name: 'login', query: { next: to.fullPath } };
  if (session.isGuest.value && to.name === 'setup') return { name: 'home' };

  const store = usePlayerStore();
  const qBot = typeof to.query.bot === 'string' && to.query.bot ? to.query.bot : null;
  if (qBot) { store.scopedBotId = qBot; return true; }
  if (store.scopedBotId && to.query.bot !== store.scopedBotId) {
    return { path: to.path, query: { ...to.query, bot: store.scopedBotId }, hash: to.hash };
  }
  return true;
});

export default router;
