import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuthService } from '../src/auth-service.js';

function memoryRepository() {
  const users = [];
  const sessions = [];
  const audits = [];
  return {
    users,
    sessions,
    audits,
    async findUserByEmail(email) { return users.find((user) => user.email === email) ?? null; },
    async insertUser(user) { users.push({ id: users.length + 1, ...user }); return users.at(-1); },
    async createSession(session) { sessions.push(session); },
    async findUserById(id) { return users.find((user) => user.id === id) ?? null; },
    async updateUserAccess(id, { role, status }) { const user = users.find((item) => item.id === id); Object.assign(user, { role, status }); return user; },
    async insertAudit(event) { audits.push(event); },
  };
}

test('a newly registered account is pending and cannot create a session', async () => {
  const repository = memoryRepository();
  const auth = createAuthService({ repository, now: () => new Date('2026-07-28T12:00:00Z') });

  const account = await auth.register({ name: 'Pessoa de Teste', email: 'pessoa@example.com', password: 'senha-de-teste' });

  assert.equal(account.status, 'pending');
  assert.equal(account.role, 'visualizador');
  await assert.rejects(() => auth.login({ email: 'pessoa@example.com', password: 'senha-de-teste' }), { code: 'ACCOUNT_PENDING' });
  assert.equal(repository.audits[0].action, 'user.registered');
});

test('an approved account creates an opaque server-side session', async () => {
  const repository = memoryRepository();
  const auth = createAuthService({ repository, now: () => new Date('2026-07-28T12:00:00Z'), sessionTtlMs: 60_000 });
  const account = await auth.register({ name: 'Pessoa de Teste', email: 'pessoa@example.com', password: 'senha-de-teste' });
  repository.users[0].status = 'active';
  repository.users[0].role = 'campo';

  const session = await auth.login({ email: account.email, password: 'senha-de-teste' });

  assert.equal(session.user.role, 'campo');
  assert.match(session.token, /^[A-Za-z0-9_-]{40,}$/);
  assert.equal(repository.sessions.length, 1);
  assert.notEqual(repository.sessions[0].tokenHash, session.token);
  assert.equal(repository.sessions[0].userId, account.id);
});

test('only an administrator can approve a pending account and select an operational role', async () => {
  const repository = memoryRepository();
  const auth = createAuthService({ repository, now: () => new Date('2026-07-28T12:00:00Z') });
  const pending = await auth.register({ name: 'Pessoa de Teste', email: 'pessoa@example.com', password: 'senha-de-teste' });
  const admin = await repository.insertUser({ name: 'Admin', email: 'admin@example.com', passwordHash: 'hash', role: 'administrador', status: 'active', createdAt: '2026-07-28T12:00:00Z' });

  const approved = await auth.approveUser({ actor: admin, userId: pending.id, role: 'campo' });

  assert.equal(approved.status, 'active');
  assert.equal(approved.role, 'campo');
  assert.equal(repository.audits.at(-1).action, 'user.approved');
  await assert.rejects(() => auth.approveUser({ actor: approved, userId: pending.id, role: 'visualizador' }), { code: 'FORBIDDEN' });
});
