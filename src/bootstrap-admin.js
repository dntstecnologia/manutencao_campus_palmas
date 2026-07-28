import { createRepository } from './repository.js';
import { hashPassword } from './security.js';

const { DATABASE_PATH = './runtime/app.sqlite', BOOTSTRAP_ADMIN_NAME, BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD } = process.env;
if (!BOOTSTRAP_ADMIN_NAME || !BOOTSTRAP_ADMIN_EMAIL || !BOOTSTRAP_ADMIN_PASSWORD) {
  console.error('Defina BOOTSTRAP_ADMIN_NAME, BOOTSTRAP_ADMIN_EMAIL e BOOTSTRAP_ADMIN_PASSWORD somente neste processo.');
  process.exit(2);
}

const repository = createRepository({ filename: DATABASE_PATH });
repository.initialize();
const user = repository.bootstrapAdmin({
  name: BOOTSTRAP_ADMIN_NAME.trim(),
  email: BOOTSTRAP_ADMIN_EMAIL.trim().toLowerCase(),
  passwordHash: await hashPassword(BOOTSTRAP_ADMIN_PASSWORD),
  now: new Date().toISOString(),
});
if (!user) {
  console.error('Bootstrap recusado: já existe pelo menos um usuário no banco.');
  process.exit(1);
}
console.log(`Administrador inicial criado para ${user.email}.`);
