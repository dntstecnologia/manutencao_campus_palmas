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
  const first = importLegacyXlsx({ repository, filename: source, now: '2026-07-28T15:00:00Z' });
  const second = importLegacyXlsx({ repository, filename: source, now: '2026-07-28T15:01:00Z' });
  assert.equal(first.rowsRead, 1149);
  assert.equal(repository.countWorkOrders(), 1149);
  assert.equal(second.rowsRead, 1149);
  assert.equal(repository.countWorkOrders(), 1149);
});
