import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRepository } from '../src/repository.js';
import { hashPassword } from '../src/security.js';
import { createHttpServer } from '../src/server.js';

const VALID_JPEG = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRQBAwQEBQQFCQUFCRQNCw0UFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFP/AABEIAAEAAQMBEQACEQEDEQH/xAGiAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgsQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+gEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoLEQACAQIEBAMEBwUEBAABAncAAQIDEQQFITEGEkFRB2FxEyIygQgUQpGhscEJIzNS8BVictEKFiQ04SXxFxgZGiYnKCkqNTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqCg4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2dri4+Tl5ufo6ery8/T19vf4+fr/2gAMAwEAAhEDEQA/AP1ToA//2Q==', 'base64');
const VALID_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

function createMinimalPdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1 1] >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(Buffer.byteLength(body));
    body += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(body);
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(body);
}

const VALID_PDF = createMinimalPdf();

async function startTestApp(t) {
  const folder = await mkdtemp(join(tmpdir(), 'manutencao-http-'));
  t.after(async () => rm(folder, { recursive: true, force: true }));
  const repository = createRepository({ filename: join(folder, 'app.sqlite') });
  repository.initialize();
  repository.bootstrapAdmin({ name: 'Admin', email: 'admin@example.com', passwordHash: await hashPassword('senha-admin-de-teste'), now: '2026-07-28T12:00:00Z' });
  const server = createHttpServer({ repository, secureCookies: false, uploadDirectory: join(folder, 'private-uploads'), evidenceLimits: { maxFilesPerActorWorkOrder: 3, maxBytesPerActorWorkOrder: 15 * 1024 * 1024, maxGlobalBytes: 50 * 1024 * 1024, minimumFreeBytes: 0 } });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

async function startTestAppWithRepository(t) {
  const folder = await mkdtemp(join(tmpdir(), 'manutencao-http-'));
  t.after(async () => rm(folder, { recursive: true, force: true }));
  const repository = createRepository({ filename: join(folder, 'app.sqlite') });
  repository.initialize();
  repository.bootstrapAdmin({ name: 'Admin', email: 'admin@example.com', passwordHash: await hashPassword('senha-admin-de-teste'), now: '2026-07-28T12:00:00Z' });
  const server = createHttpServer({ repository, secureCookies: false, uploadDirectory: join(folder, 'private-uploads'), evidenceLimits: { maxFilesPerActorWorkOrder: 3, maxBytesPerActorWorkOrder: 15 * 1024 * 1024, maxGlobalBytes: 50 * 1024 * 1024, minimumFreeBytes: 0 } });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { origin: `http://127.0.0.1:${server.address().port}`, repository, server, folder };
}

test('public login page is rendered and registration creates a pending account', async (t) => {
  const origin = await startTestApp(t);
  const page = await fetch(`${origin}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Acesso à manutenção/i);

  const response = await fetch(`${origin}/api/auth/register`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Pessoa de Teste', email: 'pessoa@example.com', password: 'senha-de-teste' }),
  });
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { status: 'pending' });
});

test('pending user is denied and active admin receives an HttpOnly session cookie', async (t) => {
  const origin = await startTestApp(t);
  const pending = await fetch(`${origin}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'naoexiste@example.com', password: 'senha-qualquer' }),
  });
  assert.equal(pending.status, 401);

  const login = await fetch(`${origin}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'admin@example.com', password: 'senha-admin-de-teste' }),
  });
  assert.equal(login.status, 200);
  assert.match(login.headers.get('set-cookie'), /HttpOnly/);
  assert.deepEqual(await login.json(), { user: { id: 1, name: 'Admin', email: 'admin@example.com', role: 'administrador' } });
});

test('administrator can list and approve pending accounts through authenticated routes', async (t) => {
  const origin = await startTestApp(t);
  const registration = await fetch(`${origin}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Pessoa de Teste', email: 'pessoa@example.com', password: 'senha-de-teste' }) });
  assert.equal(registration.status, 201);
  const login = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'senha-admin-de-teste' }) });
  const cookie = login.headers.get('set-cookie').split(';', 1)[0];
  const users = await fetch(`${origin}/api/admin/users`, { headers: { cookie } });
  assert.equal(users.status, 200);
  const pending = (await users.json()).users.find((user) => user.email === 'pessoa@example.com');
  assert.equal(pending.status, 'pending');
  const approval = await fetch(`${origin}/api/admin/users/${pending.id}/approve`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ role: 'campo' }) });
  assert.equal(approval.status, 200);
  assert.deepEqual(await approval.json(), { user: { id: pending.id, name: 'Pessoa de Teste', email: 'pessoa@example.com', role: 'campo', status: 'active' } });
});

test('encarregado can list only active field-user identities for assignment', async (t) => {
  const origin = await startTestApp(t);
  const adminLogin = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'senha-admin-de-teste' }) });
  const adminCookie = adminLogin.headers.get('set-cookie').split(';', 1)[0];
  for (const account of [
    { name: 'Encarregado', email: 'encarregado@example.com', password: 'senha-encarregado', role: 'encarregado' },
    { name: 'Pessoa de Campo', email: 'campo@example.com', password: 'senha-pessoa-campo', role: 'campo' },
  ]) {
    await fetch(`${origin}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(account) });
    const listed = await (await fetch(`${origin}/api/admin/users`, { headers: { cookie: adminCookie } })).json();
    const pending = listed.users.find((user) => user.email === account.email);
    await fetch(`${origin}/api/admin/users/${pending.id}/approve`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ role: account.role }) });
  }
  const login = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'encarregado@example.com', password: 'senha-encarregado' }) });
  const cookie = login.headers.get('set-cookie').split(';', 1)[0];
  const response = await fetch(`${origin}/api/field-users`, { headers: { cookie } });
  assert.equal(response.status, 200);
  const { users } = await response.json();
  assert.deepEqual(users, [{ id: 3, name: 'Pessoa de Campo' }]);
  assert.equal(Object.hasOwn(users[0], 'email'), false);
});

test('operational shell requires a session and renders the access-management view for an admin', async (t) => {
  const origin = await startTestApp(t);
  assert.equal((await fetch(`${origin}/app`)).status, 403);
  const login = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'senha-admin-de-teste' }) });
  const cookie = login.headers.get('set-cookie').split(';', 1)[0];
  const app = await fetch(`${origin}/app`, { headers: { cookie } });
  assert.equal(app.status, 200);
  assert.match(app.headers.get('content-security-policy'), /script-src 'self';/);
  assert.doesNotMatch(app.headers.get('content-security-policy'), /script-src[^;]*unsafe-inline/);
  const html = await app.text();
  assert.match(html, /Gestão de acessos/);
  assert.match(html, /Ordens de Serviço/);
  assert.match(html, /\/assets\/app\.js/);
  assert.match(html, /Buscar por OS, edificação ou descrição/);
  assert.match(html, /<th>Ação<\/th>/);
});

test('authenticated operational shell loads its static interface assets separately', async (t) => {
  const origin = await startTestApp(t);
  const login = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'senha-admin-de-teste' }) });
  const cookie = login.headers.get('set-cookie').split(';', 1)[0];
  const app = await fetch(`${origin}/app`, { headers: { cookie } });
  assert.equal(app.status, 200);
  assert.match(app.headers.get('content-security-policy'), /script-src 'self';/);
  assert.doesNotMatch(app.headers.get('content-security-policy'), /script-src[^;]*unsafe-inline/);
  assert.match(app.headers.get('content-security-policy'), /style-src 'self';/);
  assert.doesNotMatch(app.headers.get('content-security-policy'), /style-src[^;]*unsafe-inline/);
  const html = await app.text();
  assert.match(html, /href="\/assets\/app\.css"/);
  assert.match(html, /src="\/assets\/app\.js"/);
  assert.match(html, /Força-Tarefa de Manutenção/);
  assert.match(html, /Visão Geral/);
  assert.match(html, /Por Quadrante/);
  assert.match(html, /Ordens de Serviço/);
  assert.match(html, /Quadro de Atendimentos/);
  assert.match(html, /\/assets\/campus-map\.jpg/);
  assert.match(html, /id="metricCards"/);
  assert.match(html, /Status Original/);
  for (const field of ['description', 'sourceStatus', 'location', 'category', 'requester', 'serviceStartedAt', 'team', 'concludedAt']) assert.match(html, new RegExp(`name="${field}"`));
  assert.match(html, /Orçamentos da OS/);
  assert.match(html, /Enviar orçamento/);
  assert.match(html, /Revisar orçamento/);
  assert.match(html, /Atribuir equipe de campo/);
  assert.match(html, /Relatório de produtividade/);
  assert.match(html, /productivity-form/);
  assert.match(html, /Sincronizações pendentes/);
  const script = await fetch(`${origin}/assets/app.js`);
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type'), /application\/javascript/);
  assert.match(await script.text(), /\/api\/work-orders\/\$\{form\.dataset\.workOrderId\}\/assign/);
  const stylesheet = await fetch(`${origin}/assets/app.css`);
  assert.equal(stylesheet.status, 200);
  assert.match(stylesheet.headers.get('content-type'), /text\/css/);
  const css = await stylesheet.text();
  assert.match(css, /\.page\s*\{[^}]*display:\s*none/);
  assert.match(css, /\.page\.active\s*\{[^}]*display:\s*block/);
  assert.match(css, /\.kanban\s*\{[^}]*display:\s*grid/);
  assert.match(css, /\.kanban-list\s*\{[^}]*overflow-y:\s*auto/);
  const map = await fetch(`${origin}/assets/campus-map.jpg`);
  assert.equal(map.status, 200);
  assert.match(map.headers.get('content-type'), /image\/jpeg/);
  assert.ok((await map.arrayBuffer()).byteLength > 100_000);
  const worker = await fetch(`${origin}/service-worker.js`);
  assert.equal(worker.status, 200);
  const workerSource = await worker.text();
  assert.match(workerSource, /manutencao-shell/);
  assert.match(workerSource, /network-first/);
  assert.doesNotMatch(workerSource, /['"]\/app['"]/);
  assert.match(workerSource, /Promise\.allSettled/);
  assert.match(workerSource, /event\.waitUntil/);
  const finalScript = await (await fetch(`${origin}/assets/app.js`)).text();
  assert.match(finalScript, /\/budgets\/\$\{form\.dataset\.version\}\/reviews/);
  assert.match(finalScript, /objectStore\('completions'/);
  assert.match(finalScript, /syncPendingCompletions/);
});

test('field interface uses the private assigned-work-order queue and offers acceptance', async (t) => {
  const origin = await startTestApp(t);
  const login = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'senha-admin-de-teste' }) });
  const cookie = login.headers.get('set-cookie').split(';', 1)[0];
  const html = await (await fetch(`${origin}/app`, { headers: { cookie } })).text();
  assert.match(html, /Minha fila de campo/);
  assert.match(html, /Registrar levantamento/);
  assert.match(html, /Concluir OS/);
  const script = await (await fetch(`${origin}/assets/app.js`)).text();
  assert.match(script, /\/api\/field\/work-orders/);
  assert.match(script, /navigator\.geolocation/);
  assert.match(script, /openstreetmap\.org/);
  assert.match(script, /indexedDB/);
  assert.match(script, /serviceWorker/);
  assert.match(script, /\/accept/);
});

test('authenticated user can list imported work orders through the API', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'manutencao-orders-'));
  t.after(async () => rm(folder, { recursive: true, force: true }));
  const repository = createRepository({ filename: join(folder, 'app.sqlite') }); repository.initialize();
  repository.bootstrapAdmin({ name: 'Admin', email: 'admin@example.com', passwordHash: await hashPassword('senha-admin-de-teste'), now: '2026-07-28T12:00:00Z' });
  const facility = repository.upsertFacility({ sourceCode: 'A01', name: 'Bloco A', quadrant: 'Q1' });
  repository.upsertWorkOrder({ legacyKey: 'os:123:1', sourceNumber: '123', facilityId: facility.id, description: 'Trocar lâmpada', sourceStatus: 'Aberta' });
  const server = createHttpServer({ repository, secureCookies: false, uploadDirectory: join(folder, 'private-uploads'), evidenceLimits: { maxFilesPerActorWorkOrder: 3, maxBytesPerActorWorkOrder: 15 * 1024 * 1024, maxGlobalBytes: 50 * 1024 * 1024, minimumFreeBytes: 0 } }); await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve)); t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'senha-admin-de-teste' }) });
  const cookie = login.headers.get('set-cookie').split(';', 1)[0];
  const response = await fetch(`${origin}/api/work-orders`, { headers: { cookie } });
  assert.equal(response.status, 200);
  const listed = (await response.json()).workOrders;
  assert.equal(listed.length, 1);
  assert.deepEqual({ sourceNumber: listed[0].sourceNumber, facilityCode: listed[0].facilityCode, facilityName: listed[0].facilityName, quadrant: listed[0].quadrant, description: listed[0].description, sourceStatus: listed[0].sourceStatus },
    { sourceNumber: '123', facilityCode: 'A01', facilityName: 'Bloco A', quadrant: 'Q1', description: 'Trocar lâmpada', sourceStatus: 'Aberta' });
  const searched = await fetch(`${origin}/api/work-orders?q=lampada`, { headers: { cookie } });
  assert.equal(searched.status, 200);
  assert.equal((await searched.json()).workOrders.length, 1);
  const detail = await fetch(`${origin}/api/work-orders/1`, { headers: { cookie } });
  assert.equal(detail.status, 200);
  assert.equal((await detail.json()).workOrder.sourceNumber, '123');
  const update = await fetch(`${origin}/api/work-orders/1`, { method: 'PATCH', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({
    description: 'Trocar luminária', location: 'Sala 12', category: 'Elétrica ou Iluminação',
    requester: 'Direção', serviceStartedAt: '2026-07-28', team: 'Equipe Alfa', concludedAt: null,
  }) });
  assert.equal(update.status, 200);
  const statusUpdate = await fetch(`${origin}/api/work-orders/1/status`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ sourceStatus: 'Em Atendimento' }) });
  assert.equal(statusUpdate.status, 200);
  const edited = (await (await fetch(`${origin}/api/work-orders/1`, { headers: { cookie } })).json()).workOrder;
  assert.deepEqual({ description: edited.description, sourceStatus: edited.sourceStatus, location: edited.location, category: edited.category, requester: edited.requester, serviceStartedAt: edited.serviceStartedAt, team: edited.team, concludedAt: edited.concludedAt }, {
    description: 'Trocar luminária', sourceStatus: 'Em Atendimento', location: 'Sala 12', category: 'Elétrica ou Iluminação', requester: 'Direção', serviceStartedAt: '2026-07-28', team: 'Equipe Alfa', concludedAt: null,
  });
  const updateAudit = repository.listAudit().find((event) => event.action === 'work_order.updated');
  assert.equal(updateAudit.action, 'work_order.updated');
  assert.deepEqual(JSON.parse(updateAudit.detail_json).changes.description, { before: 'Trocar lâmpada', after: 'Trocar luminária' });
  const create = await fetch(`${origin}/api/work-orders`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ sourceNumber: 'NOVA-1', description: 'Vazamento no telhado' }) });
  assert.equal(create.status, 201);
  assert.equal((await create.json()).workOrder.description, 'Vazamento no telhado');
  const budget = await fetch(`${origin}/api/work-orders/1/budgets`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ totalCents: 125000, notes: 'Cotação inicial', attachmentKeys: ['private/budget.pdf'] }) });
  assert.equal(budget.status, 201);
  assert.deepEqual(await budget.json(), { version: 1, status: 'em_analise' });
});

test('approved PU-CMPE back-office user can open, edit and budget a work order', async (t) => {
  const origin = await startTestApp(t);
  await fetch(`${origin}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Equipe PU-CMPE', email: 'campo@example.com', password: 'senha-de-campo' }) });
  const adminLogin = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'senha-admin-de-teste' }) });
  const adminCookie = adminLogin.headers.get('set-cookie').split(';', 1)[0];
  const users = (await (await fetch(`${origin}/api/admin/users`, { headers: { cookie: adminCookie } })).json()).users;
  const fieldUser = users.find((user) => user.email === 'campo@example.com');
  await fetch(`${origin}/api/admin/users/${fieldUser.id}/approve`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ role: 'pucmpe' }) });
  const fieldLogin = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'campo@example.com', password: 'senha-de-campo' }) });
  const fieldCookie = fieldLogin.headers.get('set-cookie').split(';', 1)[0];
  const create = await fetch(`${origin}/api/work-orders`, { method: 'POST', headers: { cookie: fieldCookie, 'content-type': 'application/json' }, body: JSON.stringify({ description: 'Solicitação interna PU-CMPE' }) });
  assert.equal(create.status, 201);
  const created = await create.json();
  const update = await fetch(`${origin}/api/work-orders/${created.workOrder.id}`, { method: 'PATCH', headers: { cookie: fieldCookie, 'content-type': 'application/json' }, body: JSON.stringify({ description: 'Solicitação interna atualizada' }) });
  assert.equal(update.status, 200);
  assert.equal((await update.json()).workOrder.description, 'Solicitação interna atualizada');
  const fieldBudget = await fetch(`${origin}/api/work-orders/${created.workOrder.id}/budgets`, { method: 'POST', headers: { cookie: fieldCookie, 'content-type': 'application/json' }, body: JSON.stringify({ notes: 'Orçamento preparado pela equipe interna', totalCents: 98000 }) });
  assert.equal(fieldBudget.status, 201);
  assert.deepEqual(await fieldBudget.json(), { version: 1, status: 'em_analise' });
});

test('field user receives 403 when attempting to open, edit or submit a budget for a work order', async (t) => {
  const origin = await startTestApp(t);
  const adminLogin = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'senha-admin-de-teste' }) });
  const adminCookie = adminLogin.headers.get('set-cookie').split(';', 1)[0];
  const created = await fetch(`${origin}/api/work-orders`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ description: 'OS para validar segregação' }) });
  const { workOrder } = await created.json();

  await fetch(`${origin}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Equipe de Campo', email: 'campo@example.com', password: 'senha-de-campo' }) });
  const users = (await (await fetch(`${origin}/api/admin/users`, { headers: { cookie: adminCookie } })).json()).users;
  const fieldUser = users.find((user) => user.email === 'campo@example.com');
  const approval = await fetch(`${origin}/api/admin/users/${fieldUser.id}/approve`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ role: 'campo' }) });
  assert.equal(approval.status, 200);
  const fieldLogin = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'campo@example.com', password: 'senha-de-campo' }) });
  const fieldCookie = fieldLogin.headers.get('set-cookie').split(';', 1)[0];

  const list = await fetch(`${origin}/api/work-orders`, { headers: { cookie: fieldCookie } });
  const detail = await fetch(`${origin}/api/work-orders/${workOrder.id}`, { headers: { cookie: fieldCookie } });
  const open = await fetch(`${origin}/api/work-orders`, { method: 'POST', headers: { cookie: fieldCookie, 'content-type': 'application/json' }, body: JSON.stringify({ description: 'OS indevida' }) });
  const edit = await fetch(`${origin}/api/work-orders/${workOrder.id}`, { method: 'PATCH', headers: { cookie: fieldCookie, 'content-type': 'application/json' }, body: JSON.stringify({ description: 'Edição indevida', sourceStatus: 'em_atendimento' }) });
  const budget = await fetch(`${origin}/api/work-orders/${workOrder.id}/budgets`, { method: 'POST', headers: { cookie: fieldCookie, 'content-type': 'application/json' }, body: JSON.stringify({ notes: 'Orçamento indevido', totalCents: 98000 }) });
  const evidence = await fetch(`${origin}/api/work-orders/${workOrder.id}/evidence`, { method: 'POST', headers: { cookie: fieldCookie, 'content-type': 'image/jpeg', 'x-file-name': 'nao-atribuida.jpg' }, body: VALID_JPEG });

  assert.equal(list.status, 403);
  assert.equal(detail.status, 403);
  assert.equal(open.status, 403);
  assert.equal(edit.status, 403);
  assert.equal(budget.status, 403);
  assert.equal(evidence.status, 403);
});

test('visualizer receives only dashboard-safe work-order fields', async (t) => {
  const { origin, repository } = await startTestAppWithRepository(t);
  const adminCookie = (await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'senha-admin-de-teste' }) })).headers.get('set-cookie').split(';', 1)[0];
  repository.upsertWorkOrder({ legacyKey: 'os:private:1', sourceNumber: 'PRIVATE', description: 'OS visível', sourceStatus: 'OS Aberta', requester: 'Pessoa solicitante', team: 'Equipe interna', legacyHistory: 'Histórico restrito', lastUpdatedBy: 'Pessoa interna' });
  await fetch(`${origin}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Consulta', email: 'consulta@example.com', password: 'senha-consulta' }) });
  const user = (await (await fetch(`${origin}/api/admin/users`, { headers: { cookie: adminCookie } })).json()).users.find((entry) => entry.email === 'consulta@example.com');
  await fetch(`${origin}/api/admin/users/${user.id}/approve`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ role: 'visualizador' }) });
  const cookie = (await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'consulta@example.com', password: 'senha-consulta' }) })).headers.get('set-cookie').split(';', 1)[0];
  const listed = (await (await fetch(`${origin}/api/work-orders`, { headers: { cookie } })).json()).workOrders[0];
  for (const privateField of ['requester', 'team', 'legacyHistory', 'lastUpdatedBy', 'fieldResponsible', 'assignedBy', 'legacyAssignedAt', 'assignmentStatus']) assert.equal(Object.hasOwn(listed, privateField), false);
  assert.equal(listed.description, 'OS visível');
});

test('designated field member can accept only their assigned work order and receives an auditable queue status', async (t) => {
  const { origin, repository } = await startTestAppWithRepository(t);
  const adminLogin = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'senha-admin-de-teste' }) });
  const adminCookie = adminLogin.headers.get('set-cookie').split(';', 1)[0];
  const created = await fetch(`${origin}/api/work-orders`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ description: 'OS para aceite de campo' }) });
  const { workOrder } = await created.json();
  await fetch(`${origin}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Membro de Campo', email: 'membro@example.com', password: 'senha-de-membro' }) });
  const users = (await (await fetch(`${origin}/api/admin/users`, { headers: { cookie: adminCookie } })).json()).users;
  const member = users.find((user) => user.email === 'membro@example.com');
  await fetch(`${origin}/api/admin/users/${member.id}/approve`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ role: 'campo' }) });
  const memberLogin = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'membro@example.com', password: 'senha-de-membro' }) });
  const memberCookie = memberLogin.headers.get('set-cookie').split(';', 1)[0];

  const denied = await fetch(`${origin}/api/work-orders/${workOrder.id}/accept`, { method: 'POST', headers: { cookie: memberCookie } });
  assert.equal(denied.status, 403);
  await fetch(`${origin}/api/work-orders/${workOrder.id}/assign`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ userId: member.id }) });
  const accepted = await fetch(`${origin}/api/work-orders/${workOrder.id}/accept`, { method: 'POST', headers: { cookie: memberCookie } });
  assert.equal(accepted.status, 200);
  assert.deepEqual(await accepted.json(), { assignment: { workOrderId: workOrder.id, status: 'aceita' } });
  const queue = await fetch(`${origin}/api/field/work-orders`, { headers: { cookie: memberCookie } });
  assert.equal((await queue.json()).workOrders[0].assignmentStatus, 'aceita');
  assert.equal(repository.listAudit().at(-1).action, 'work_order.accepted');
});

test('assigned field member records a structured material survey and changes the OS to awaiting budget', async (t) => {
  const { origin, repository } = await startTestAppWithRepository(t);
  const adminLogin = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'senha-admin-de-teste' }) });
  const adminCookie = adminLogin.headers.get('set-cookie').split(';', 1)[0];
  const created = await fetch(`${origin}/api/work-orders`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ description: 'OS para levantamento de materiais' }) });
  const { workOrder } = await created.json();
  await fetch(`${origin}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Vistoriador', email: 'vistoriador@example.com', password: 'senha-de-vistoriador' }) });
  const member = (await (await fetch(`${origin}/api/admin/users`, { headers: { cookie: adminCookie } })).json()).users.find((user) => user.email === 'vistoriador@example.com');
  await fetch(`${origin}/api/admin/users/${member.id}/approve`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ role: 'campo' }) });
  const fieldCookie = (await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'vistoriador@example.com', password: 'senha-de-vistoriador' }) })).headers.get('set-cookie').split(';', 1)[0];
  await fetch(`${origin}/api/work-orders/${workOrder.id}/assign`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ userId: member.id }) });
  const beforeAcceptance = await fetch(`${origin}/api/work-orders/${workOrder.id}/material-surveys`, { method: 'POST', headers: { cookie: fieldCookie, 'content-type': 'application/json' }, body: JSON.stringify({ inspectionNote: 'Tentativa antes do aceite.', items: [{ kind: 'material', description: 'Luminária LED', quantity: 1, unit: 'unidade' }] }) });
  assert.equal(beforeAcceptance.status, 403);
  await fetch(`${origin}/api/work-orders/${workOrder.id}/accept`, { method: 'POST', headers: { cookie: fieldCookie } });
  const survey = await fetch(`${origin}/api/work-orders/${workOrder.id}/material-surveys`, { method: 'POST', headers: { cookie: fieldCookie, 'content-type': 'application/json' }, body: JSON.stringify({ inspectionNote: 'Substituir luminárias danificadas.', items: [{ kind: 'material', description: 'Luminária LED', quantity: 4, unit: 'unidade' }] }) });
  assert.equal(survey.status, 201);
  assert.deepEqual(await survey.json(), { survey: { id: 1, status: 'aguardando_orcamento' } });
  assert.equal(repository.getWorkOrder(workOrder.id).sourceStatus, 'aguardando_orcamento');
  assert.equal(repository.listAudit().at(-1).action, 'material_survey.recorded');
});

test('assigned field member uploads only structurally valid JPEG, PNG and PDF evidence', async (t) => {
  const { origin, repository, folder } = await startTestAppWithRepository(t);
  const adminCookie = (await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'senha-admin-de-teste' }) })).headers.get('set-cookie').split(';', 1)[0];
  const { workOrder } = await (await fetch(`${origin}/api/work-orders`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ description: 'OS com evidência privada' }) })).json();
  await fetch(`${origin}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Técnica de Campo', email: 'tecnica@example.com', password: 'senha-da-tecnica' }) });
  const member = (await (await fetch(`${origin}/api/admin/users`, { headers: { cookie: adminCookie } })).json()).users.find((user) => user.email === 'tecnica@example.com');
  await fetch(`${origin}/api/admin/users/${member.id}/approve`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ role: 'campo' }) });
  await fetch(`${origin}/api/work-orders/${workOrder.id}/assign`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ userId: member.id }) });
  const fieldCookie = (await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'tecnica@example.com', password: 'senha-da-tecnica' }) })).headers.get('set-cookie').split(';', 1)[0];
  for (const [contentType, filename, body] of [
    ['image/jpeg', 'quadro-eletrico.jpg', VALID_JPEG],
    ['image/png', 'quadro-eletrico.png', VALID_PNG],
    ['application/pdf', 'laudo.pdf', VALID_PDF],
  ]) {
    const uploaded = await fetch(`${origin}/api/work-orders/${workOrder.id}/evidence`, { method: 'POST', headers: { cookie: fieldCookie, 'content-type': contentType, 'x-file-name': filename }, body });
    assert.equal(uploaded.status, 201, `${contentType} válido deve ser aceito`);
    const { evidence } = await uploaded.json();
    assert.match(evidence.storageKey, /^private\/evidence\//);
    assert.deepEqual({ contentType: evidence.contentType, size: evidence.size, filename: evidence.filename }, { contentType, size: body.length, filename });
  }
  assert.equal(repository.listPrivateUploads(workOrder.id).length, 3);
  assert.equal((await stat(join(folder, 'private-uploads'))).mode & 0o777, 0o700);
  for (const storedFilename of await readdir(join(folder, 'private-uploads'))) {
    assert.equal((await stat(join(folder, 'private-uploads', storedFilename))).mode & 0o777, 0o600);
  }
  for (const [contentType, filename, body] of [
    ['image/jpeg', 'truncado.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0])],
    ['image/png', 'truncado.png', VALID_PNG.subarray(0, 16)],
    ['application/pdf', 'truncado.pdf', Buffer.from('%PDF-1.4\nconteudo arbitrario')],
  ]) {
    const truncated = await fetch(`${origin}/api/work-orders/${workOrder.id}/evidence`, { method: 'POST', headers: { cookie: fieldCookie, 'content-type': contentType, 'x-file-name': filename }, body });
    assert.equal(truncated.status, 400, `${contentType} truncado deve ser rejeitado`);
    assert.equal((await truncated.json()).code, 'INVALID_EVIDENCE_UPLOAD');
  }
  const spoofed = await fetch(`${origin}/api/work-orders/${workOrder.id}/evidence`, { method: 'POST', headers: { cookie: fieldCookie, 'content-type': 'image/jpeg', 'x-file-name': 'nao-e-jpeg.jpg' }, body: Buffer.from('não é uma imagem') });
  assert.equal(spoofed.status, 400);
  assert.equal((await spoofed.json()).code, 'INVALID_EVIDENCE_UPLOAD');
  const rejected = await fetch(`${origin}/api/work-orders/${workOrder.id}/evidence`, { method: 'POST', headers: { cookie: fieldCookie, 'content-type': 'text/plain', 'x-file-name': 'nota.txt' }, body: 'indesejado' });
  assert.equal(rejected.status, 400);
  const overQuota = await fetch(`${origin}/api/work-orders/${workOrder.id}/evidence`, { method: 'POST', headers: { cookie: fieldCookie, 'content-type': 'image/jpeg', 'x-file-name': 'quarta-evidencia.jpg' }, body: VALID_JPEG });
  assert.equal(overQuota.status, 429);
  assert.equal((await overQuota.json()).code, 'EVIDENCE_QUOTA_EXCEEDED');
});

test('field completion requires acceptance of the assigned OS', async (t) => {
  const { origin } = await startTestAppWithRepository(t);
  const adminCookie = (await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'senha-admin-de-teste' }) })).headers.get('set-cookie').split(';', 1)[0];
  const { workOrder } = await (await fetch(`${origin}/api/work-orders`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ description: 'OS que exige aceite para baixa' }) })).json();
  await fetch(`${origin}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Técnico sem aceite', email: 'sem-aceite@example.com', password: 'senha-de-teste' }) });
  const member = (await (await fetch(`${origin}/api/admin/users`, { headers: { cookie: adminCookie } })).json()).users.find((user) => user.email === 'sem-aceite@example.com');
  await fetch(`${origin}/api/admin/users/${member.id}/approve`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ role: 'campo' }) });
  await fetch(`${origin}/api/work-orders/${workOrder.id}/assign`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ userId: member.id }) });
  const fieldCookie = (await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'sem-aceite@example.com', password: 'senha-de-teste' }) })).headers.get('set-cookie').split(';', 1)[0];
  const completion = await fetch(`${origin}/api/work-orders/${workOrder.id}/complete`, { method: 'POST', headers: { cookie: fieldCookie, 'content-type': 'application/json' }, body: JSON.stringify({ executionNote: 'Baixa indevida.', evidence: ['private/evidence.jpg'], location: { latitude: -10.1848, longitude: -48.3336, accuracyMeters: 9, capturedAt: '2026-07-28T20:15:00.000Z' } }) });
  assert.equal(completion.status, 403);
  assert.equal((await completion.json()).code, 'FORBIDDEN');
  await fetch(`${origin}/api/work-orders/${workOrder.id}/accept`, { method: 'POST', headers: { cookie: fieldCookie } });
  const fakeEvidence = await fetch(`${origin}/api/work-orders/${workOrder.id}/complete`, { method: 'POST', headers: { cookie: fieldCookie, 'content-type': 'application/json' }, body: JSON.stringify({ executionNote: 'Baixa com chave inventada.', evidence: ['private/evidence-inventada.jpg'], location: { latitude: -10.1848, longitude: -48.3336, accuracyMeters: 9, capturedAt: '2026-07-28T20:15:00.000Z' } }) });
  assert.equal(fakeEvidence.status, 400);
  assert.equal((await fakeEvidence.json()).code, 'INVALID_COMPLETION');
});

test('any designated field member completes a work order and credits all assignees', async (t) => {
  const { origin, repository } = await startTestAppWithRepository(t);
  const adminLogin = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'senha-admin-de-teste' }) });
  const adminCookie = adminLogin.headers.get('set-cookie').split(';', 1)[0];
  const { workOrder } = await (await fetch(`${origin}/api/work-orders`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ description: 'OS coletiva para baixa' }) })).json();
  const fieldCookies = [];
  for (const [name, email] of [['Campo Um', 'campo1@example.com'], ['Campo Dois', 'campo2@example.com']]) {
    await fetch(`${origin}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, email, password: 'senha-de-campo' }) });
    const member = (await (await fetch(`${origin}/api/admin/users`, { headers: { cookie: adminCookie } })).json()).users.find((user) => user.email === email);
    await fetch(`${origin}/api/admin/users/${member.id}/approve`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ role: 'campo' }) });
    await fetch(`${origin}/api/work-orders/${workOrder.id}/assign`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ userId: member.id }) });
    fieldCookies.push((await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'senha-de-campo' }) })).headers.get('set-cookie').split(';', 1)[0]);
  }
  const location = { latitude: -10.1848, longitude: -48.3336, accuracyMeters: 12.4, capturedAt: '2026-07-28T20:15:00.000Z' };
  await fetch(`${origin}/api/work-orders/${workOrder.id}/accept`, { method: 'POST', headers: { cookie: fieldCookies[0] } });
  const { evidence } = await (await fetch(`${origin}/api/work-orders/${workOrder.id}/evidence`, { method: 'POST', headers: { cookie: fieldCookies[0], 'content-type': 'image/jpeg', 'x-file-name': 'baixa-coletiva.jpg' }, body: VALID_JPEG })).json();
  const completion = await fetch(`${origin}/api/work-orders/${workOrder.id}/complete`, { method: 'POST', headers: { cookie: fieldCookies[0], 'content-type': 'application/json' }, body: JSON.stringify({ executionNote: 'Serviço concluído e conferido.', evidence: [evidence.storageKey], location }) });
  assert.equal(completion.status, 200);
  assert.deepEqual(await completion.json(), { completion: { workOrderId: workOrder.id, location } });
  assert.equal(repository.getWorkOrder(workOrder.id).sourceStatus, 'concluida');
  assert.deepEqual(repository.getProductivitySummary(2), { completedActivities: 1 });
  assert.deepEqual(repository.getProductivitySummary(3), { completedActivities: 1 });
  assert.equal(repository.listAudit().at(-1).action, 'work_order.completed');
  const uploadAfterCompletion = await fetch(`${origin}/api/work-orders/${workOrder.id}/evidence`, { method: 'POST', headers: { cookie: fieldCookies[0], 'content-type': 'image/jpeg', 'x-file-name': 'apos-baixa.jpg' }, body: VALID_JPEG });
  assert.equal(uploadAfterCompletion.status, 400);
  assert.equal((await uploadAfterCompletion.json()).code, 'WORK_ORDER_NOT_OPEN_FOR_EVIDENCE');
});

test('field completion is blocked while the OS awaits budget or acquisition release', async (t) => {
  const { origin } = await startTestAppWithRepository(t);
  const adminLogin = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'senha-admin-de-teste' }) });
  const adminCookie = adminLogin.headers.get('set-cookie').split(';', 1)[0];
  const { workOrder } = await (await fetch(`${origin}/api/work-orders`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ description: 'OS pendente de materiais' }) })).json();
  await fetch(`${origin}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Técnico de Campo', email: 'tecnico@example.com', password: 'senha-de-campo' }) });
  const member = (await (await fetch(`${origin}/api/admin/users`, { headers: { cookie: adminCookie } })).json()).users.find((user) => user.email === 'tecnico@example.com');
  await fetch(`${origin}/api/admin/users/${member.id}/approve`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ role: 'campo' }) });
  await fetch(`${origin}/api/work-orders/${workOrder.id}/assign`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ userId: member.id }) });
  const fieldCookie = (await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'tecnico@example.com', password: 'senha-de-campo' }) })).headers.get('set-cookie').split(';', 1)[0];
  await fetch(`${origin}/api/work-orders/${workOrder.id}/accept`, { method: 'POST', headers: { cookie: fieldCookie } });
  await fetch(`${origin}/api/work-orders/${workOrder.id}/material-surveys`, { method: 'POST', headers: { cookie: fieldCookie, 'content-type': 'application/json' }, body: JSON.stringify({ inspectionNote: 'Precisa de material.', items: [{ kind: 'material', description: 'Cimento', quantity: 1, unit: 'saco' }] }) });
  const { evidence } = await (await fetch(`${origin}/api/work-orders/${workOrder.id}/evidence`, { method: 'POST', headers: { cookie: fieldCookie, 'content-type': 'image/jpeg', 'x-file-name': 'tentativa.jpg' }, body: VALID_JPEG })).json();
  const completion = await fetch(`${origin}/api/work-orders/${workOrder.id}/complete`, { method: 'POST', headers: { cookie: fieldCookie, 'content-type': 'application/json' }, body: JSON.stringify({ executionNote: 'Tentativa antecipada.', evidence: [evidence.storageKey], location: { latitude: -10.1848, longitude: -48.3336, accuracyMeters: 9, capturedAt: '2026-07-28T20:15:00.000Z' } }) });
  assert.equal(completion.status, 400);
  assert.equal((await completion.json()).code, 'WORK_ORDER_NOT_READY_FOR_COMPLETION');
});

test('authorized back-office user can list budget versions and view proposal details for a work order', async (t) => {
  const origin = await startTestApp(t);
  const login = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'senha-admin-de-teste' }) });
  const cookie = login.headers.get('set-cookie').split(';', 1)[0];
  const created = await fetch(`${origin}/api/work-orders`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ description: 'OS para consulta de orçamento' }) });
  const { workOrder } = await created.json();
  await fetch(`${origin}/api/work-orders/${workOrder.id}/budgets`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ notes: 'Cotação inicial', totalCents: 125000, attachmentKeys: ['private/cotacao-1.pdf'] }) });
  await fetch(`${origin}/api/work-orders/${workOrder.id}/budgets`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ notes: 'Cotação revisada', totalCents: 119000, attachmentKeys: ['private/cotacao-2.pdf'] }) });

  const list = await fetch(`${origin}/api/work-orders/${workOrder.id}/budgets`, { headers: { cookie } });
  assert.equal(list.status, 200);
  const listed = (await list.json()).budgets;
  assert.deepEqual(listed.map(({ createdAt, ...budget }) => budget), [
    { version: 1, status: 'em_analise', totalCents: 125000 },
    { version: 2, status: 'em_analise', totalCents: 119000 },
  ]);
  assert.match(listed[0].createdAt, /^\d{4}-\d{2}-\d{2}T/);

  const detail = await fetch(`${origin}/api/work-orders/${workOrder.id}/budgets/2`, { headers: { cookie } });
  assert.equal(detail.status, 200);
  const { createdAt, ...budget } = (await detail.json()).budget;
  assert.deepEqual(budget, {
    version: 2,
    authorUserId: 1,
    totalCents: 119000,
    notes: 'Cotação revisada',
    attachmentKeys: ['private/cotacao-2.pdf'],
    status: 'em_analise',
    reviews: [],
  });
  assert.match(createdAt, /^\d{4}-\d{2}-\d{2}T/);
});

test('authorized coordinator retrieves field productivity by person, team and week for a chosen period', async (t) => {
  const { origin, repository } = await startTestAppWithRepository(t);
  const ana = repository.insertUser({ name: 'Ana de Campo', email: 'ana-relatorio@example.com', passwordHash: 'hash', role: 'campo', status: 'active', createdAt: '2026-07-01T00:00:00Z' });
  const order = repository.createWorkOrder({ description: 'OS concluída para relatório' });
  repository.assignWorkOrder({ workOrderId: order.id, userId: ana.id });
  repository.acceptWorkOrderAssignment({ workOrderId: order.id, userId: ana.id });
  repository.completeWorkOrder({ workOrderId: order.id, actorUserId: ana.id, executionNote: 'Concluída.', evidence: ['private/evidence.jpg'], location: { latitude: -10.1848, longitude: -48.3336, accuracyMeters: 9, capturedAt: '2026-07-08T14:00:00.000Z' }, completedAt: '2026-07-08T14:00:00.000Z' });
  const login = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'senha-admin-de-teste' }) });
  const cookie = login.headers.get('set-cookie').split(';', 1)[0];
  const report = await fetch(`${origin}/api/reports/field-productivity?startDate=2026-07-01&endDate=2026-07-31`, { headers: { cookie } });
  assert.equal(report.status, 200);
  assert.deepEqual(await report.json(), {
    period: { startDate: '2026-07-01', endDate: '2026-07-31' },
    people: [{ userId: ana.id, name: 'Ana de Campo', completedActivities: 1 }],
    team: { completedActivities: 1, completedWorkOrders: 1 },
    weeks: [
      { weekStart: '2026-06-29', completedActivities: 0, completedWorkOrders: 0 },
      { weekStart: '2026-07-06', completedActivities: 1, completedWorkOrders: 1 },
      { weekStart: '2026-07-13', completedActivities: 0, completedWorkOrders: 0 },
      { weekStart: '2026-07-20', completedActivities: 0, completedWorkOrders: 0 },
      { weekStart: '2026-07-27', completedActivities: 0, completedWorkOrders: 0 },
    ],
  });
  const invalidPeriod = await fetch(`${origin}/api/reports/field-productivity?startDate=2026-02-31&endDate=2026-07-31`, { headers: { cookie } });
  assert.equal(invalidPeriod.status, 400);
  assert.equal((await invalidPeriod.json()).code, 'INVALID_PRODUCTIVITY_PERIOD');
});

test('PU-CMPE can approve a submitted budget with a mandatory comment and audit record', async (t) => {
  const { origin, repository } = await startTestAppWithRepository(t);
  const adminLogin = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'senha-admin-de-teste' }) });
  const adminCookie = adminLogin.headers.get('set-cookie').split(';', 1)[0];
  const created = await fetch(`${origin}/api/work-orders`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ description: 'OS para aprovação orçamentária' }) });
  const { workOrder } = await created.json();
  await fetch(`${origin}/api/work-orders/${workOrder.id}/budgets`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ notes: 'Proposta para análise', totalCents: 125000 }) });

  await fetch(`${origin}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Analista PU-CMPE', email: 'analista@example.com', password: 'senha-da-analista' }) });
  const users = (await (await fetch(`${origin}/api/admin/users`, { headers: { cookie: adminCookie } })).json()).users;
  const analyst = users.find((user) => user.email === 'analista@example.com');
  await fetch(`${origin}/api/admin/users/${analyst.id}/approve`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ role: 'pucmpe' }) });
  const analystLogin = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'analista@example.com', password: 'senha-da-analista' }) });
  const analystCookie = analystLogin.headers.get('set-cookie').split(';', 1)[0];

  const review = await fetch(`${origin}/api/work-orders/${workOrder.id}/budgets/1/reviews`, { method: 'POST', headers: { cookie: analystCookie, 'content-type': 'application/json' }, body: JSON.stringify({ decision: 'aprovada', comment: 'Valores e anexos conferidos.' }) });
  assert.equal(review.status, 200);
  assert.deepEqual(await review.json(), { budget: { version: 1, status: 'aprovada' } });
  assert.deepEqual(repository.listAudit().at(-1).action, 'budget.reviewed');
  assert.equal(repository.getWorkOrder(workOrder.id).sourceStatus, 'aguardando_aquisicao');
  const released = await fetch(`${origin}/api/work-orders/${workOrder.id}/release-execution`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ note: 'Materiais disponíveis no almoxarifado.' }) });
  assert.equal(released.status, 200);
  assert.deepEqual(await released.json(), { workOrder: { id: workOrder.id, sourceStatus: 'em_atendimento' } });
  assert.equal(repository.listAudit().at(-1).action, 'work_order.execution_released');

  for (const notes of ['Proposta sem comentário', 'Proposta reprovada', 'Proposta com ajustes']) {
    const submission = await fetch(`${origin}/api/work-orders/${workOrder.id}/budgets`, { method: 'POST', headers: { cookie: adminCookie, 'content-type': 'application/json' }, body: JSON.stringify({ notes }) });
    assert.equal(submission.status, 201);
  }
  const missingComment = await fetch(`${origin}/api/work-orders/${workOrder.id}/budgets/2/reviews`, { method: 'POST', headers: { cookie: analystCookie, 'content-type': 'application/json' }, body: JSON.stringify({ decision: 'reprovada', comment: '   ' }) });
  assert.equal(missingComment.status, 400);
  assert.equal((await missingComment.json()).code, 'INVALID_BUDGET_REVIEW');
  const rejected = await fetch(`${origin}/api/work-orders/${workOrder.id}/budgets/3/reviews`, { method: 'POST', headers: { cookie: analystCookie, 'content-type': 'application/json' }, body: JSON.stringify({ decision: 'reprovada', comment: 'A cotação está incompleta.' }) });
  assert.deepEqual(await rejected.json(), { budget: { version: 3, status: 'reprovada' } });
  const adjustments = await fetch(`${origin}/api/work-orders/${workOrder.id}/budgets/4/reviews`, { method: 'POST', headers: { cookie: analystCookie, 'content-type': 'application/json' }, body: JSON.stringify({ decision: 'ajustes_solicitados', comment: 'Apresente nova cotação.' }) });
  assert.deepEqual(await adjustments.json(), { budget: { version: 4, status: 'ajustes_solicitados' } });
});

test('budget author cannot review their own proposal', async (t) => {
  const origin = await startTestApp(t);
  const cookie = (await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'senha-admin-de-teste' }) })).headers.get('set-cookie').split(';', 1)[0];
  const { workOrder } = await (await fetch(`${origin}/api/work-orders`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ description: 'OS para segregação de orçamento' }) })).json();
  await fetch(`${origin}/api/work-orders/${workOrder.id}/budgets`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ notes: 'Cotação do próprio administrador' }) });
  const selfReview = await fetch(`${origin}/api/work-orders/${workOrder.id}/budgets/1/reviews`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ decision: 'aprovada', comment: 'Autoaprovação indevida.' }) });
  assert.equal(selfReview.status, 403);
  assert.equal((await selfReview.json()).code, 'FORBIDDEN');
});

test('workflow status changes use the dedicated command and terminal states remain protected', async (t) => {
  const origin = await startTestApp(t);
  const cookie = (await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'senha-admin-de-teste' }) })).headers.get('set-cookie').split(';', 1)[0];
  const { workOrder } = await (await fetch(`${origin}/api/work-orders`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ description: 'OS com estado protegido' }) })).json();
  const genericMutation = await fetch(`${origin}/api/work-orders/${workOrder.id}`, { method: 'PATCH', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ sourceStatus: 'Em Atendimento' }) });
  assert.equal(genericMutation.status, 400);
  const mutation = await fetch(`${origin}/api/work-orders/${workOrder.id}/status`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ sourceStatus: 'Em Atendimento' }) });
  assert.equal(mutation.status, 200);
  assert.equal((await mutation.json()).workOrder.sourceStatus, 'Em Atendimento');
  for (const sourceStatus of ['Concluída', 'Cancelada', 'concluida', 'cancelada']) {
    const protectedMutation = await fetch(`${origin}/api/work-orders/${workOrder.id}/status`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ sourceStatus }) });
    assert.equal(protectedMutation.status, 400);
    assert.equal((await protectedMutation.json()).code, 'INVALID_WORK_ORDER');
  }
  const invalid = await fetch(`${origin}/api/work-orders/${workOrder.id}/status`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ sourceStatus: 'qualquer-coisa' }) });
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).code, 'INVALID_WORK_ORDER');
  const invalidDate = await fetch(`${origin}/api/work-orders/${workOrder.id}`, { method: 'PATCH', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ serviceStartedAt: '2026-99-99' }) });
  assert.equal(invalidDate.status, 400);
  assert.equal((await invalidDate.json()).code, 'INVALID_WORK_ORDER');
});

test('logout revokes the server-side session and expires the cookie', async (t) => {
  const origin = await startTestApp(t);
  const login = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'senha-admin-de-teste' }) });
  const cookie = login.headers.get('set-cookie').split(';', 1)[0];
  const logout = await fetch(`${origin}/api/auth/logout`, { method: 'POST', headers: { cookie } });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie') ?? '', /Max-Age=0/);
  assert.equal((await fetch(`${origin}/api/auth/me`, { headers: { cookie } })).status, 403);
});

test('login is temporarily throttled after repeated invalid credentials from the same client', async (t) => {
  const origin = await startTestApp(t);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'credencial-errada' }) });
    assert.equal(response.status, 401);
  }
  const throttled = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'credencial-errada' }) });
  assert.equal(throttled.status, 429);
  assert.equal((await throttled.json()).code, 'LOGIN_THROTTLED');
});

test('login throttle survives a server restart because attempts are stored in SQLite', async (t) => {
  const { origin, repository, server } = await startTestAppWithRepository(t);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await fetch(`${origin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'credencial-errada' }) });
    assert.equal(response.status, 401);
  }
  await new Promise((resolve) => server.close(resolve));
  const restarted = createHttpServer({ repository, secureCookies: false });
  await new Promise((resolve) => restarted.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => restarted.close(resolve)));
  const restartedOrigin = `http://127.0.0.1:${restarted.address().port}`;
  const response = await fetch(`${restartedOrigin}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'credencial-errada' }) });
  assert.equal(response.status, 429);
  assert.equal((await response.json()).code, 'LOGIN_THROTTLED');
});
