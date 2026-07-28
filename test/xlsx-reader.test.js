import test from 'node:test';
import assert from 'node:assert/strict';
import { readXlsxSheet } from '../src/xlsx-reader.js';

const source = '/opt/data/cache/documents/doc_c1a02d2b6f2c_Manutenção_UFT_Campus_Palmas_Força_Tarefa_EdificacoesDB_1.xlsx';

test('reads the delivered legacy OS worksheet with normalized headers', () => {
  const sheet = readXlsxSheet(source, 'Ordens de Serviço');
  assert.equal(sheet.rows.length, 1149);
  assert.equal(sheet.headers[0], 'Cód. Prédio');
  assert.equal(sheet.headers[2], 'Nº OS');
  assert.equal(sheet.headers[11], 'Descrição');
  assert.ok(sheet.rows.every((row) => Object.hasOwn(row, 'Nº OS')));
});
