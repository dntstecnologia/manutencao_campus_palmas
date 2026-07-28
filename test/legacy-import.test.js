import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeLegacyOrders } from '../src/legacy-import.js';

test('normalizes legacy OS rows with stable keys even for duplicated and blank source numbers', () => {
  const result = normalizeLegacyOrders([
    { 'Cód.\nPrédio': 'A01', 'Prédio': 'Bloco A', Quadrante: 'Q1', 'Nº OS': '123', Descrição: 'Trocar lâmpada', 'Status Atual': 'Concluída', Sala: '101', 'Tipo de Área': 'Sala' },
    { 'Cód.\nPrédio': 'A01', 'Prédio': 'Bloco A', Quadrante: 'Q1', 'Nº OS': '123', Descrição: 'Trocar lâmpada', 'Status Atual': 'Concluída', Sala: '101', 'Tipo de Área': 'Sala' },
    { 'Cód.\nPrédio': 'B02', 'Prédio': 'Bloco B', Quadrante: 'Q2', 'Nº OS': 'Sem número', Descrição: 'Vazamento', 'Status Atual': '', Sala: '12', 'Tipo de Área': 'Banheiro' },
  ]);

  assert.equal(result.orders.length, 3);
  assert.deepEqual(result.orders.map((order) => order.legacyKey), ['os:123:1', 'os:123:2', 'row:3']);
  assert.deepEqual(result.orders.map((order) => order.status), ['concluida', 'concluida', 'pendente']);
  assert.equal(result.orders[2].sourceNumber, null);
  assert.deepEqual(result.facilities, [
    { sourceCode: 'A01', name: 'Bloco A', quadrant: 'Q1' },
    { sourceCode: 'B02', name: 'Bloco B', quadrant: 'Q2' },
  ]);
});
