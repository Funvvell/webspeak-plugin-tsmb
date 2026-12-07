import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normalizeConfig, publicView } from '../server/config.mjs';
import {
  isBotPowerWrite,
  authorizePower,
  canGrantBotManage,
  BOT_POWER_WRITE
} from '../server/authz.mjs';
import { AppError } from '../server/util.mjs';

describe('powerPolicy config', () => {
  it('defaults to host and does not follow controlPolicy=everyone', () => {
    const cfg = normalizeConfig(
      { apiKey: 'tsmb_' + 'x'.repeat(20) },
      { controlPolicy: 'everyone' }
    );
    assert.equal(cfg.controlPolicy, 'everyone');
    assert.equal(cfg.powerPolicy, 'host');
  });

  it('accepts everyone|host|readonly for powerPolicy', () => {
    for (const v of ['everyone', 'host', 'readonly']) {
      const cfg = normalizeConfig(
        { apiKey: 'tsmb_' + 'y'.repeat(20) },
        { powerPolicy: v }
      );
      assert.equal(cfg.powerPolicy, v);
    }
    const bad = normalizeConfig(
      { apiKey: 'tsmb_' + 'z'.repeat(20) },
      { powerPolicy: 'moderators' }
    );
    assert.equal(bad.powerPolicy, 'host');
  });

  it('exposes powerPolicy in publicView without secrets', () => {
    const cfg = normalizeConfig(
      { apiKey: 'tsmb_' + 'a'.repeat(24), baseUrl: 'http://127.0.0.1:3000' },
      { powerPolicy: 'host', controlPolicy: 'everyone' }
    );
    const pub = publicView(cfg);
    assert.equal(pub.powerPolicy, 'host');
    assert.equal(pub.capability.power, true);
    assert.equal('apiKey' in pub, false);
    assert.equal('baseUrl' in pub, false);
    const raw = JSON.stringify(pub);
    assert.equal(raw.includes('tsmb_'), false);
  });
});

describe('bot power write path gate', () => {
  it('matches only POST /api/bot/:id/start|stop', () => {
    assert.equal(isBotPowerWrite('POST', '/api/bot/abc/start'), true);
    assert.equal(isBotPowerWrite('POST', '/api/bot/abc/stop'), true);
    assert.equal(isBotPowerWrite('GET', '/api/bot/abc/start'), false);
    assert.equal(isBotPowerWrite('PUT', '/api/bot/abc/start'), false);
    assert.equal(isBotPowerWrite('POST', '/api/bot'), false);
    assert.equal(isBotPowerWrite('POST', '/api/bot/abc'), false);
    assert.equal(isBotPowerWrite('POST', '/api/bot/settings'), false);
    assert.equal(isBotPowerWrite('POST', '/api/bot/abc/config'), false);
    assert.equal(isBotPowerWrite('DELETE', '/api/bot/abc'), false);
    assert.equal(isBotPowerWrite('POST', '/api/bot/abc/start/extra'), false);
    assert.equal(BOT_POWER_WRITE.test('/api/keys'), false);
  });
});

describe('authorizePower / canGrantBotManage', () => {
  const hostCtx = { self: { id: 'u-host', nickname: 'Host' } };
  const otherCtx = { self: { id: 'u-other', nickname: 'Other' } };
  const room = { hostId: 'u-host' };

  it('host policy allows only host', () => {
    assert.equal(canGrantBotManage({ context: hostCtx, room, policy: 'host' }), true);
    assert.equal(canGrantBotManage({ context: otherCtx, room, policy: 'host' }), false);
    authorizePower({ context: hostCtx, room, policy: 'host' });
    assert.throws(
      () => authorizePower({ context: otherCtx, room, policy: 'host' }),
      e => e instanceof AppError && e.code === 'POLICY_DENIED' && e.status === 403
    );
  });

  it('everyone grants manage; readonly denies', () => {
    assert.equal(canGrantBotManage({ context: otherCtx, room, policy: 'everyone' }), true);
    assert.equal(canGrantBotManage({ context: hostCtx, room, policy: 'readonly' }), false);
    authorizePower({ context: otherCtx, room, policy: 'everyone' });
    assert.throws(
      () => authorizePower({ context: hostCtx, room, policy: 'readonly' }),
      e => e instanceof AppError && e.code === 'READONLY'
    );
  });
});
