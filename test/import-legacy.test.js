import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRepository } from '../src/repository.js';
import { importLegacyXlsx } from '../src/import-legacy.js';

const source = '/opt/data/cache/documents/doc_c1a02d2b6f2c_Manutenção_UFT_Campus_Palmas_Força_Tarefa_EdificacoesDB_1.xlsx';

test('imports the delivered OS worksheet idempotently and records an auditable report', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'manutencao-import-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const repository = createRepository({ filename: join(folder, 'app.sqlite') }); repository.initialize();
  const placeholderFacility = repository.upsertFacility({ sourceCode: 'legacy-building:edificação não identificada', name: 'Edificação não identificada', quadrant: null });
  repository.upsertWorkOrder({ legacyKey: 'row:877', facilityId: placeholderFacility.id, description: 'Descrição não informada na fonte legada' });
  repository.upsertWorkOrder({ legacyKey: 'row:9999', facilityId: placeholderFacility.id, description: 'Descrição não informada na fonte legada' });
  const first = importLegacyXlsx({ repository, filename: source, now: '2026-07-28T15:00:00Z' });
  assert.equal(first.rowsRead, 1149);
  assert.equal(first.rowsSkippedEmpty, 273);
  assert.equal(first.workOrders, 876);
  assert.equal(first.placeholdersRemoved, 1);
  assert.equal(repository.countWorkOrders(), 877);
  assert.equal(repository.listAudit().filter((event) => event.action === 'legacy.import.completed').length, 1);
  assert.ok(repository.getWorkOrderByLegacyKey('row:9999'));
  const second = importLegacyXlsx({ repository, filename: source, now: '2026-07-28T15:01:00Z' });
  assert.equal(second.rowsRead, 1149);
  assert.equal(second.placeholdersRemoved, 0);
  assert.equal(repository.countWorkOrders(), 877);
});
