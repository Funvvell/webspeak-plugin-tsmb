import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig, publicView } from '../server/config.mjs';

const KEY = 'tsm' + 'b_' + 'A'.repeat(40);

test('normalizeConfig 接受合法私密配置并填默认值', () => {
  const cfg = normalizeConfig({ baseUrl: 'http://127.0.0.1:3000/', apiKey: KEY }, {});
  assert.equal(cfg.baseUrl, 'http://127.0.0.1:3000');
  assert.equal(cfg.apiKey, KEY);
  assert.equal(cfg.controlPolicy, 'everyone');
  assert.equal(cfg.pollIntervalMs, 2000);
  assert.equal(cfg.searchLimit, 20);
  assert.equal(cfg.lyricsEnabled, true);
  assert.equal(cfg.webUiUrl, '');
});

test('normalizeConfig 拒绝缺失/格式错误的 Key', () => {
  assert.throws(() => normalizeConfig({ baseUrl: 'http://x' }, {}), /API Key/);
  assert.throws(() => normalizeConfig({ baseUrl: 'http://x', apiKey: 'short' }, {}), /API Key/);
  assert.throws(() => normalizeConfig({ baseUrl: 'ftp://x', apiKey: KEY }, {}), /baseUrl/);
});

test('publicView 不泄露私密字段', () => {
  const cfg = normalizeConfig({ baseUrl: 'http://10.0.0.5:3000', apiKey: KEY }, {
    botId: 'bot-9', controlPolicy: 'host'
  });
  const view = publicView(cfg);
  const serialized = JSON.stringify(view);
  assert.equal(serialized.includes(KEY), false);
  assert.equal(serialized.includes('10.0.0.5'), false);
  assert.equal('apiKey' in view, false);
  assert.equal('baseUrl' in view, false);
  assert.equal(view.botId, 'bot-9');
  assert.equal(view.controlPolicy, 'host');
  assert.equal(view.capability.control, true);
});

test('publicConfig 越界值被 clamp，非法策略回退', () => {
  const cfg = normalizeConfig({ apiKey: KEY }, {
    controlPolicy: 'admin', pollIntervalMs: 1, searchLimit: 9999,
    searchMaxLimit: 50, progressIntervalMs: 1
  });
  assert.equal(cfg.controlPolicy, 'everyone');
  assert.equal(cfg.pollIntervalMs, 500);
  assert.equal(cfg.searchLimit, 50);
  assert.equal(cfg.progressIntervalMs, 100);
});

test('webUiUrl 只接受 http/https 绝对地址并随公开配置下发', () => {
  const cfg = normalizeConfig({ apiKey: KEY }, { webUiUrl: 'https://bot.example.com/' });
  assert.equal(cfg.webUiUrl, 'https://bot.example.com/');
  const view = publicView(cfg);
  assert.equal(view.webUiUrl, 'https://bot.example.com/');
  assert.equal(view.capability.fullWebUi, true);
  for (const bad of [
    'javascript:alert(1)', 'data:text/html,x', '/relative', 'ftp://x',
    'http://u:p@bot.example.com/', 'x'.repeat(3000), 42, null
  ]) {
    assert.equal(normalizeConfig({ apiKey: KEY }, { webUiUrl: bad }).webUiUrl, '', String(bad));
  }
});
