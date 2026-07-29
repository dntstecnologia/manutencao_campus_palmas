import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createRepository } from '../src/repository.js';

async function temporaryRepository(t) {
  const folder = await mkdtemp(join(tmpdir(), 'manutencao-test-'));
  t.after(async () => rm(folder, { recursive: true, force: true }));
  const repository = createRepository({ filename: join(folder, 'app.sqlite') });
  repository.initialize();
  return repository;
}

test('repository migrates legacy user role constraints so existing accounts can become PU-CMPE', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'manutencao-legacy-users-'));
  t.after(async () => rm(folder, { recursive: true, force: true }));
  const filename = join(folder, 'app.sqlite');
  const legacy = new DatabaseSync(filename);
  legacy.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('administrador','encarregado','campo','visualizador')),
      status TEXT NOT NULL CHECK (status IN ('pending','active','blocked')),
      created_at TEXT NOT NULL
    );
    INSERT INTO users (name, email, password_hash, role, status, created_at)
    VALUES ('Equipe Interna', 'interna@example.com', 'hash', 'visualizador', 'active', '2026-07-28T12:00:00Z');
  `);
  legacy.close();

  const repository = createRepository({ filename });
  repository.initialize();
  repository.initialize();
  const promoted = repository.updateUserAccess(1, { role: 'pucmpe', status: 'active' });

  assert.equal(promoted.role, 'pucmpe');
});

test('repository initializes the owned schema and bootstraps the first admin only once', async (t) => {
  const repository = await temporaryRepository(t);

  const first = repository.bootstrapAdmin({ name: 'Admin Inicial', email: 'admin@example.com', passwordHash: 'hash-um', now: '2026-07-28T12:00:00Z' });
  const second = repository.bootstrapAdmin({ name: 'Outro Admin', email: 'outro@example.com', passwordHash: 'hash-dois', now: '2026-07-28T12:01:00Z' });

  assert.equal(first.role, 'administrador');
  assert.equal(first.status, 'active');
  assert.equal(second, null);
  assert.equal(repository.countUsers(), 1);
  assert.equal(repository.listAudit().at(-1).action, 'user.bootstrap_admin');
  const pending = repository.insertUser({ name: 'Pessoa', email: 'pessoa@example.com', passwordHash: 'hash', role: 'visualizador', status: 'pending', createdAt: '2026-07-28T12:01:00Z' });
  const approved = repository.updateUserAccess(pending.id, { role: 'campo', status: 'active' });
  assert.equal(approved.role, 'campo');
  assert.equal(approved.status, 'active');
});

test('repository persists and edits the operational fields of an imported work order', async (t) => {
  const repository = await temporaryRepository(t);
  const facility = repository.upsertFacility({ sourceCode: '27', name: 'Edificação de Teste', quadrant: 'Q1' });
  const inserted = repository.upsertWorkOrder({
    legacyKey: 'os:17845:linha:2', sourceNumber: '17845', facilityId: facility.id,
    description: 'Trocar lâmpada', sourceStatus: 'OS Aberta', originalStatus: 'Aberta', location: 'Sala 10',
    category: 'Elétrica ou Iluminação', requester: 'Direção', serviceRequestNumber: 'SC-10',
    serviceRequestStatus: 'Solicitada', serviceRequestValueCents: 120050, sourceCreatedAt: '2026-05-07T10:00:00',
    serviceStartedAt: null, team: null, concludedAt: null, lastUpdatedBy: 'Importação', legacyHistory: 'Criada',
    fieldResponsible: null, scheduledDate: null, assignedBy: null, legacyAssignedAt: null,
  });
  const updated = repository.updateWorkOrder(inserted.id, {
    description: 'Trocar lâmpada LED', sourceStatus: 'Em Atendimento', location: 'Sala 11',
    category: 'Elétrica ou Iluminação', requester: 'Direção do câmpus', serviceStartedAt: '2026-07-28',
    team: 'Equipe Alfa', concludedAt: null,
  });

  assert.equal(repository.countWorkOrders(), 1);
  assert.deepEqual(updated, {
    id: inserted.id, legacyKey: 'os:17845:linha:2', sourceNumber: '17845', facilityId: facility.id,
    facilityCode: '27', facilityName: 'Edificação de Teste', quadrant: 'Q1', description: 'Trocar lâmpada LED',
    sourceStatus: 'Em Atendimento', originalStatus: 'Aberta', location: 'Sala 11', category: 'Elétrica ou Iluminação',
    requester: 'Direção do câmpus', serviceRequestNumber: 'SC-10', serviceRequestStatus: 'Solicitada',
    serviceRequestValueCents: 120050, sourceCreatedAt: '2026-05-07T10:00:00', serviceStartedAt: '2026-07-28',
    team: 'Equipe Alfa', concludedAt: null, lastUpdatedBy: 'Importação', legacyHistory: 'Criada',
    fieldResponsible: null, scheduledDate: null, assignedBy: null, legacyAssignedAt: null,
  });
  repository.upsertWorkOrder({
    legacyKey: 'os:17845:linha:2', sourceNumber: '17845', facilityId: facility.id,
    description: 'Descrição antiga da planilha', sourceStatus: 'OS Aberta', originalStatus: 'Aberta', location: 'Sala 10',
    category: 'Elétrica ou Iluminação', requester: 'Solicitante antigo', serviceRequestNumber: 'SC-10',
    serviceRequestStatus: 'Solicitada', serviceRequestValueCents: 120050, sourceCreatedAt: '2026-05-07T10:00:00',
    serviceStartedAt: null, team: null, concludedAt: null, lastUpdatedBy: 'Importação', legacyHistory: 'Criada',
    fieldResponsible: null, scheduledDate: null, assignedBy: null, legacyAssignedAt: null,
  });
  assert.equal(repository.getWorkOrder(inserted.id).description, 'Trocar lâmpada LED');
  assert.equal(repository.getWorkOrder(inserted.id).sourceStatus, 'Em Atendimento');
  assert.equal(repository.getWorkOrder(inserted.id).requester, 'Direção do câmpus');
  assert.deepEqual(repository.listWorkOrders(), [updated]);
  repository.updateWorkOrder(inserted.id, { requester: null, location: null, lastUpdatedBy: 'Editora Local' });
  repository.upsertWorkOrder({
    legacyKey: 'os:17845:linha:2', sourceNumber: '17845', facilityId: facility.id,
    description: 'Descrição antiga da planilha', sourceStatus: 'OS Aberta', originalStatus: 'Aberta', location: 'Sala 10',
    category: 'Elétrica ou Iluminação', requester: 'Solicitante antigo', lastUpdatedBy: 'Importação',
  });
  const clearedAfterReimport = repository.getWorkOrder(inserted.id);
  assert.equal(clearedAfterReimport.requester, null);
  assert.equal(clearedAfterReimport.location, null);
  assert.equal(clearedAfterReimport.lastUpdatedBy, 'Editora Local');
  const run = repository.recordImportRun({ sourceName: 'ordens.xlsx', sourceSha256: 'a'.repeat(64), report: { rowsRead: 2, workOrders: 1 }, createdAt: '2026-07-28T12:00:00Z' });
  assert.equal(run.sourceName, 'ordens.xlsx');
  assert.deepEqual(run.report, { rowsRead: 2, workOrders: 1 });
});

test('repository rolls back a mutation when its audit event cannot be persisted', async (t) => {
  const repository = await temporaryRepository(t);
  const order = repository.createWorkOrder({ description: 'Descrição original' });
  assert.throws(() => repository.transaction(() => {
    repository.updateWorkOrder(order.id, { description: 'Não deve persistir' });
    repository.insertAudit({ action: 'work_order.updated', actorUserId: 999_999, workOrderId: order.id, createdAt: '2026-07-28T12:00:00Z' });
  }));
  assert.equal(repository.getWorkOrder(order.id).description, 'Descrição original');
  assert.equal(repository.listAudit().length, 0);
});

test('repository assigns a work order to an internal field user and exposes it in their queue', async (t) => {
  const repository = await temporaryRepository(t);
  const fieldUser = repository.insertUser({ name: 'Equipe PU-CMPE', email: 'campo@example.com', passwordHash: 'hash', role: 'campo', status: 'active', createdAt: '2026-07-28T12:00:00Z' });
  const helper = repository.insertUser({ name: 'Ajudante PU-CMPE', email: 'ajudante@example.com', passwordHash: 'hash', role: 'campo', status: 'active', createdAt: '2026-07-28T12:00:00Z' });
  const workOrder = repository.createWorkOrder({ description: 'Reparar porta do Bloco A' });
  repository.assignWorkOrder({ workOrderId: workOrder.id, userId: fieldUser.id });
  repository.assignWorkOrder({ workOrderId: workOrder.id, userId: helper.id });
  repository.acceptWorkOrderAssignment({ workOrderId: workOrder.id, userId: fieldUser.id });
  const survey = repository.createMaterialSurvey({ workOrderId: workOrder.id, actorUserId: fieldUser.id, inspectionNote: 'Necessita vidro e chaveiro', items: [{ kind: 'material', description: 'Vidro 4mm', quantity: 2, unit: 'm²' }, { kind: 'servico_terceirizado', description: 'Chaveiro', quantity: 1, unit: 'serviço' }] });
  assert.equal(survey.status, 'aguardando_orcamento');
  assert.equal(repository.getWorkOrder(workOrder.id).sourceStatus, 'aguardando_orcamento');
  const budget = repository.createBudgetProposal({ workOrderId: workOrder.id, authorUserId: fieldUser.id, totalCents: 125000, notes: 'Cotação inicial', attachmentKeys: ['private/budget-1.pdf'] });
  assert.deepEqual(budget, { version: 1, status: 'em_analise' });
  const review = repository.reviewBudgetProposal({ workOrderId: workOrder.id, version: 1, reviewerUserId: helper.id, decision: 'aprovada', comment: 'Cotação conferida.' });
  assert.deepEqual(review, { version: 1, status: 'aprovada' });
  assert.equal(repository.releaseWorkOrderExecution(workOrder.id).sourceStatus, 'em_atendimento');

  repository.assignWorkOrder({ workOrderId: workOrder.id, userId: fieldUser.id });
  repository.assignWorkOrder({ workOrderId: workOrder.id, userId: helper.id });
  repository.acceptWorkOrderAssignment({ workOrderId: workOrder.id, userId: fieldUser.id });
  repository.completeWorkOrder({ workOrderId: workOrder.id, actorUserId: fieldUser.id, executionNote: 'Porta reparada', evidence: [{ type: 'foto', storageKey: 'protected/evidence-1.jpg' }], location: { latitude: -10.1848, longitude: -48.3336, accuracyMeters: 9, capturedAt: '2026-07-28T20:15:00.000Z' } });

  assert.deepEqual(repository.listAssignedWorkOrders(fieldUser.id), [{ id: workOrder.id, sourceNumber: null, description: 'Reparar porta do Bloco A', sourceStatus: 'concluida', assignmentStatus: 'concluida' }]);
  assert.deepEqual(repository.listAssignedWorkOrders(helper.id), [{ id: workOrder.id, sourceNumber: null, description: 'Reparar porta do Bloco A', sourceStatus: 'concluida', assignmentStatus: 'concluida' }]);
  assert.deepEqual(repository.getProductivitySummary(fieldUser.id), { completedActivities: 1 });
  assert.deepEqual(repository.getProductivitySummary(helper.id), { completedActivities: 1 });
});

test('repository summarizes field productivity by person, team and week within an inclusive date range', async (t) => {
  const repository = await temporaryRepository(t);
  const ana = repository.insertUser({ name: 'Ana de Campo', email: 'ana@example.com', passwordHash: 'hash', role: 'campo', status: 'active', createdAt: '2026-07-01T00:00:00Z' });
  const bruno = repository.insertUser({ name: 'Bruno de Campo', email: 'bruno@example.com', passwordHash: 'hash', role: 'campo', status: 'active', createdAt: '2026-07-01T00:00:00Z' });
  for (const [description, assignees, actor, completedAt] of [
    ['OS coletiva', [ana, bruno], ana, '2026-07-01T14:00:00.000Z'],
    ['OS Ana', [ana], ana, '2026-07-08T14:00:00.000Z'],
    ['OS Bruno', [bruno], bruno, '2026-07-10T14:00:00.000Z'],
  ]) {
    const order = repository.createWorkOrder({ description });
    for (const member of assignees) repository.assignWorkOrder({ workOrderId: order.id, userId: member.id });
    repository.acceptWorkOrderAssignment({ workOrderId: order.id, userId: actor.id });
    repository.completeWorkOrder({ workOrderId: order.id, actorUserId: actor.id, executionNote: 'Concluída.', evidence: ['private/evidence.jpg'], location: { latitude: -10.1848, longitude: -48.3336, accuracyMeters: 9, capturedAt: completedAt }, completedAt });
  }

  assert.deepEqual(repository.getFieldProductivityReport({ startDate: '2026-07-01', endDate: '2026-07-31' }), {
    period: { startDate: '2026-07-01', endDate: '2026-07-31' },
    people: [
      { userId: ana.id, name: 'Ana de Campo', completedActivities: 2 },
      { userId: bruno.id, name: 'Bruno de Campo', completedActivities: 2 },
    ],
    team: { completedActivities: 4, completedWorkOrders: 3 },
    weeks: [
      { weekStart: '2026-06-29', completedActivities: 2, completedWorkOrders: 1 },
      { weekStart: '2026-07-06', completedActivities: 2, completedWorkOrders: 2 },
      { weekStart: '2026-07-13', completedActivities: 0, completedWorkOrders: 0 },
      { weekStart: '2026-07-20', completedActivities: 0, completedWorkOrders: 0 },
      { weekStart: '2026-07-27', completedActivities: 0, completedWorkOrders: 0 },
    ],
  });
});

test('repository atomically enforces evidence quota and revalidates that the work order is open', async (t) => {
  const repository = await temporaryRepository(t);
  const fieldUser = repository.insertUser({ name: 'Campo', email: 'quota@example.com', passwordHash: 'hash', role: 'campo', status: 'active', createdAt: '2026-07-28T12:00:00Z' });
  const workOrder = repository.createWorkOrder({ description: 'OS com reserva atômica' });
  repository.assignWorkOrder({ workOrderId: workOrder.id, userId: fieldUser.id });
  const limits = { maxFilesPerActorWorkOrder: 1, maxBytesPerActorWorkOrder: 100, maxGlobalBytes: 100 };
  const upload = (storageKey) => repository.recordPrivateUpload({ workOrderId: workOrder.id, actorUserId: fieldUser.id, storageKey, filename: 'evidencia.jpg', contentType: 'image/jpeg', size: 10, createdAt: '2026-07-28T12:00:00Z', limits });

  assert.equal(upload('private/evidence/primeira.jpg').accepted, true);
  assert.deepEqual(upload('private/evidence/segunda.jpg'), { accepted: false, reason: 'quota' });
  repository.acceptWorkOrderAssignment({ workOrderId: workOrder.id, userId: fieldUser.id });
  repository.completeWorkOrder({ workOrderId: workOrder.id, actorUserId: fieldUser.id, executionNote: 'Concluída', evidence: [], location: { latitude: -10, longitude: -48, accuracyMeters: 5, capturedAt: '2026-07-28T13:00:00Z' } });
  assert.deepEqual(upload('private/evidence/apos-conclusao.jpg'), { accepted: false, reason: 'closed' });
});
