import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword, hashToken, newSessionToken } from '../src/security.js';

test('hashPassword never stores a plaintext password and verifies the original password', async () => {
  const password = 'senha-segura-de-teste';
  const encoded = await hashPassword(password);

  assert.notEqual(encoded, password);
  assert.match(encoded, /^scrypt\$[0-9]+\$[0-9]+\$[0-9]+\$[a-f0-9]+\$[a-f0-9]+$/);
  assert.equal(await verifyPassword(password, encoded), true);
});

test('verifyPassword rejects a wrong password', async () => {
  const encoded = await hashPassword('senha-correta');
  assert.equal(await verifyPassword('senha-incorreta', encoded), false);
});

test('new session tokens are opaque, unique and only their hash is suitable for persistence', () => {
  const first = newSessionToken();
  const second = newSessionToken();

  assert.match(first, /^[A-Za-z0-9_-]{40,}$/);
  assert.notEqual(first, second);
  assert.notEqual(hashToken(first), first);
  assert.equal(hashToken(first), hashToken(first));
});
