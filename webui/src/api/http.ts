import router from '../router/index.js';
import { useSession } from '../composables/useSession.js';

let installed = false;
const nativeFetch: typeof window.fetch = window.fetch.bind(window);

declare global {
  interface Window { __WS_SERVER_URL__?: string; }
}

/** 把相对 /api/... 请求前置到宿主下发的后端根（含临时凭证）。 */
function withBase(input: RequestInfo | URL): RequestInfo | URL {
  const base = window.__WS_SERVER_URL__ || '';
  if (!base) return input;
  if (typeof input === 'string' && input.startsWith('/api/')) return base + input;
  if (input instanceof URL && input.origin === location.origin && input.pathname.startsWith('/api/')) {
    return base + input.pathname + input.search;
  }
  if (typeof Request !== 'undefined' && input instanceof Request) {
    const raw = input.url;
    if (raw.startsWith(location.origin + '/api/')) {
      return new Request(base + raw.slice(location.origin.length), input);
    }
  }
  return input;
}

/**
 * Wraps fetch so every call:
 *   - routes through the WebSpeak plugin backend (serverUrl)
 *   - omits cookies (the backend injects the server-side API key)
 *   - on 401 from /api/*: clear local session, redirect to /login
 */
export function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const merged: RequestInit = {
    credentials: 'omit',
    ...init,
    headers: { ...(init.headers ?? {}) },
  };
  return nativeFetch(withBase(input), merged).then(async (res) => {
    if (res.status === 401 && shouldTriggerRefresh(input)) {
      const session = useSession();
      await session.refresh();
      const current = router.currentRoute.value;
      if (current.name !== 'login' && current.name !== 'first-run') {
        await router.replace({ name: 'login', query: { next: current.fullPath } });
      }
    }
    return res;
  });
}

function shouldTriggerRefresh(input: RequestInfo | URL): boolean {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  return url.startsWith('/api/') && !url.startsWith('/api/session/');
}

/** Replaces window.fetch with apiFetch so existing call sites do not need to be touched. */
export function installApiClient(): void {
  if (installed) return;
  installed = true;
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    return apiFetch(input, init ?? {});
  }) as typeof window.fetch;
  (window as unknown as { __originalFetch?: typeof fetch }).__originalFetch = nativeFetch;
}
