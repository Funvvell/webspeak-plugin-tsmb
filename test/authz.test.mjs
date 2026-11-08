import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter, authorize, validateAction, validateSearch, RATE_RULES } from '../server/authz.mjs';
import { normalizeConfig } from '../server/config.mjs';
import { AppError } from '../server/util.mjs';

const KEY = 'tsm' + 'b_' + 'C'.repeat(40);
const cfg = normalizeConfig({ apiKey: KEY }, { searchMaxLimit: 30 });
const context = { self: { id: 'u1', nickname: 'User' }, scope: { key: 's' }, appId: 'a' };

test('createRateLimiter 令牌桶按窗口放行与拒绝', () => {
  const limiter = createRateLimiter();
  const rule = { capacity: 2, refillMs: 10000 };
  assert.equal(limiter.check('u1', rule), true);
  assert.equal(limiter.check('u1', rule), true);
  assert.equal(limiter.check('u1', rule), false);
  assert.equal(limiter.check('u2', rule), true);
});

const hasCode = code => error => error instanceof AppError && error.code === code;

test('authorize 三档策略', () => {
  assert.equal(authorize({ context, room: { hostId: 'u1' }, policy: 'readonly', isRead: true }), true);
  assert.throws(
    () => authorize({ context, room: { hostId: 'u1' }, policy: 'readonly', isRead: false }),
    hasCode('READONLY')
  );
  assert.throws(
    () => authorize({ context, room: { hostId: 'u2' }, policy: 'host', isRead: false }),
    hasCode('POLICY_DENIED')
  );
  assert.equal(authorize({ context, room: { hostId: 'u1' }, policy: 'host', isRead: false }), true);
  assert.equal(authorize({ context, room: { hostId: null }, policy: 'everyone', isRead: false }), true);
});

test('validateAction 白名单与范围校验', () => {
  assert.deepEqual(validateAction('volume', { volume: 50, evil: 1 }, cfg), { volume: 50 });
  assert.throws(() => validateAction('volume', { volume: 101 }, cfg), hasCode('INVALID_ARGUMENT'));
  assert.throws(() => validateAction('volume', {}, cfg), /required/);
  assert.throws(() => validateAction('mode', { mode: 'shuffle' }, cfg), hasCode('INVALID_ARGUMENT'));
  assert.deepEqual(validateAction('mode', { mode: 'rloop' }, cfg), { mode: 'rloop' });
  assert.throws(() => validateAction('no-such-action', {}, cfg), /未知操作/);
  assert.deepEqual(validateAction('pause', {}, cfg), {});
  const song = validateAction('play-song', {
    song: { id: 'x', name: 'N', url: 'secret-internal' }
  }, cfg);
  assert.equal(song.song.id, 'x');
  assert.equal('url' in song.song, false);
});

test('validateSearch clamp 与平台校验', () => {
  const params = new URLSearchParams({ q: '  hello  ', limit: '999', offset: '-4' });
  assert.deepEqual(validateSearch(params, cfg), { q: 'hello', limit: 30, offset: 0 });
  assert.throws(() => validateSearch(new URLSearchParams({ q: '' }), cfg), hasCode('INVALID_ARGUMENT'));
  assert.throws(
    () => validateSearch(new URLSearchParams({ q: 'x', platform: 'myspace' }), cfg),
    hasCode('INVALID_ARGUMENT')
  );
  assert.equal(RATE_RULES.control.capacity, 10);
});
