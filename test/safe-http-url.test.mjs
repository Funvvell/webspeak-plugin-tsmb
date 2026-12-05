import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 与 client/index.html 中的实现保持一致（入口页自包含，测试侧镜像同一规则）。
function safeHttpUrl(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048) return '';
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    if (url.username || url.password) return '';
    return url.href;
  } catch {
    return '';
  }
}

function readConfiguredUrl(context, defaultUrl = 'https://music.oldb.top') {
  const raw = context?.config?.webUiUrl;
  if (raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim())) {
    return { url: defaultUrl, issue: null, usedDefault: true };
  }
  const url = safeHttpUrl(typeof raw === 'string' ? raw : '');
  if (!url) return { url: '', issue: 'invalid_web_ui_url', usedDefault: false };
  return { url, issue: null, usedDefault: false };
}

test('safeHttpUrl 只接受无凭证的绝对 http(s)', () => {
  assert.equal(safeHttpUrl('https://music.oldb.top'), 'https://music.oldb.top/');
  assert.equal(safeHttpUrl('http://example.com/path'), 'http://example.com/path');
  assert.equal(safeHttpUrl('  https://music.oldb.top/app  '), 'https://music.oldb.top/app');
  assert.equal(safeHttpUrl('javascript:alert(1)'), '');
  assert.equal(safeHttpUrl('data:text/html,hi'), '');
  assert.equal(safeHttpUrl('/relative'), '');
  assert.equal(safeHttpUrl('https://user:pass@evil.example/'), '');
  assert.equal(safeHttpUrl('ftp://example.com'), '');
  assert.equal(safeHttpUrl(''), '');
  assert.equal(safeHttpUrl('x'.repeat(2049)), '');
});

test('缺省或空白 webUiUrl 回落到默认站；非法值进入指南态', () => {
  assert.deepEqual(readConfiguredUrl({ config: {} }), {
    url: 'https://music.oldb.top',
    issue: null,
    usedDefault: true
  });
  assert.deepEqual(readConfiguredUrl({ config: { webUiUrl: '   ' } }), {
    url: 'https://music.oldb.top',
    issue: null,
    usedDefault: true
  });
  assert.deepEqual(readConfiguredUrl({ config: { webUiUrl: 'javascript:void(0)' } }), {
    url: '',
    issue: 'invalid_web_ui_url',
    usedDefault: false
  });
  assert.deepEqual(readConfiguredUrl({ config: { webUiUrl: 'https://music.example/ui' } }), {
    url: 'https://music.example/ui',
    issue: null,
    usedDefault: false
  });
});

test('入口 HTML 内含同名规则与默认站文案', async () => {
  const html = await readFile(path.join(root, 'client/index.html'), 'utf8');
  assert.match(html, /const DEFAULT_WEB_UI_URL = 'https:\/\/music\.oldb\.top'/);
  assert.match(html, /function safeHttpUrl\(value\)/);
  assert.match(html, /url\.username \|\| url\.password/);
  assert.match(html, /invalid_web_ui_url/);
  assert.match(html, /在新标签页打开/);
  assert.match(html, /不要填 <code>127\.0\.0\.1<\/code>/);
  assert.match(html, /不需要再填写 apiKey \/ baseUrl/);
  assert.match(html, /webUiUrl/);
  assert.equal(html.includes('server/main'), false);
});