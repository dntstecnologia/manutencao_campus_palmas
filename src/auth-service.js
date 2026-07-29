import { hashPassword, hashToken, newSessionToken, verifyPassword } from './security.js';

export class AuthError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function normalizeEmail(email) {
  return String(email ?? '').trim().toLowerCase();
}

export function createAuthService({ repository, now = () => new Date(), sessionTtlMs = 1000 * 60 * 60 * 12 }) {
  const supportsTransactions = typeof repository.transaction === 'function';
  return {
    async register({ name, email, password }) {
      const cleanName = String(name ?? '').trim();
      const cleanEmail = normalizeEmail(email);
      if (cleanName.length < 3) throw new AuthError('INVALID_NAME', 'Informe seu nome completo.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) throw new AuthError('INVALID_EMAIL', 'Informe um e-mail válido.');
      if (await repository.findUserByEmail(cleanEmail)) throw new AuthError('EMAIL_ALREADY_REGISTERED', 'Este e-mail já está cadastrado.');

      const passwordHash = await hashPassword(password);
      const createdAt = now().toISOString();
      const userInput = { name: cleanName, email: cleanEmail, passwordHash, role: 'visualizador', status: 'pending', createdAt };
      let user;
      if (supportsTransactions) {
        user = repository.transaction(() => {
          const inserted = repository.insertUser(userInput);
          repository.insertAudit({ action: 'user.registered', actorUserId: inserted.id, targetUserId: inserted.id, createdAt });
          return inserted;
        });
      } else {
        user = await repository.insertUser(userInput);
        await repository.insertAudit({ action: 'user.registered', actorUserId: user.id, targetUserId: user.id, createdAt });
      }
      return { id: user.id, name: user.name, email: user.email, role: user.role, status: user.status };
    },

    async login({ email, password }) {
      const user = await repository.findUserByEmail(normalizeEmail(email));
      if (!user || !(await verifyPassword(password, user.passwordHash))) {
        throw new AuthError('INVALID_CREDENTIALS', 'E-mail ou senha inválidos.');
      }
      if (user.status === 'pending') throw new AuthError('ACCOUNT_PENDING', 'Seu acesso ainda aguarda aprovação do administrador.');
      if (user.status !== 'active') throw new AuthError('ACCOUNT_BLOCKED', 'Esta conta não está habilitada para acesso.');

      const token = newSessionToken();
      const issuedAt = now();
      const sessionInput = { tokenHash: hashToken(token), userId: user.id, createdAt: issuedAt.toISOString(), expiresAt: new Date(issuedAt.getTime() + sessionTtlMs).toISOString() };
      if (supportsTransactions) repository.transaction(() => {
        repository.createSession(sessionInput);
        repository.insertAudit({ action: 'session.created', actorUserId: user.id, createdAt: issuedAt.toISOString() });
      });
      else {
        await repository.createSession(sessionInput);
        await repository.insertAudit({ action: 'session.created', actorUserId: user.id, createdAt: issuedAt.toISOString() });
      }
      return { token, user: { id: user.id, name: user.name, email: user.email, role: user.role } };
    },

    async approveUser({ actor, userId, role }) {
      const allowedRoles = new Set(['administrador', 'encarregado', 'pucmpe', 'campo', 'visualizador']);
      if (!actor || actor.role !== 'administrador') throw new AuthError('FORBIDDEN', 'Somente administradores podem aprovar acessos.');
      if (!allowedRoles.has(role)) throw new AuthError('INVALID_ROLE', 'Papel de acesso inválido.');
      const target = await repository.findUserById(Number(userId));
      if (!target) throw new AuthError('USER_NOT_FOUND', 'Usuário não encontrado.');
      const approvedAt = now().toISOString();
      let updated;
      if (supportsTransactions) updated = repository.transaction(() => {
        const changed = repository.updateUserAccess(target.id, { role, status: 'active' });
        repository.insertAudit({ action: 'user.approved', actorUserId: actor.id, targetUserId: changed.id, detailJson: JSON.stringify({ role }), createdAt: approvedAt });
        return changed;
      });
      else {
        updated = await repository.updateUserAccess(target.id, { role, status: 'active' });
        await repository.insertAudit({ action: 'user.approved', actorUserId: actor.id, targetUserId: updated.id, detailJson: JSON.stringify({ role }), createdAt: approvedAt });
      }
      return { id: updated.id, name: updated.name, email: updated.email, role: updated.role, status: updated.status };
    },
  };
}
