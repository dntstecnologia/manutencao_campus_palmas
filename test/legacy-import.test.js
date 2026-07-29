import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeLegacyOrders } from '../src/legacy-import.js';

test('normalizes legacy OS rows with stable keys even for duplicated and blank source numbers', () => {
  const result = normalizeLegacyOrders([
    { 'Cód. Prédio': 'A01', 'Prédio': 'Bloco A', Quadrante: 'Q1', 'Nº OS': '123', Descrição: 'Trocar lâmpada', 'Status Original': 'Aberta', 'Status Atual': 'Concluída', Sala: '101', 'Tipo de Área': 'Elétrica ou Iluminação', Solicitante: 'Unidade A', 'SC Nº': 'SC-9', 'SC Status': 'Entregue', 'SC Valor (R$)': '970.87', 'Criado em': '07/05/2024 11:10:09', 'Início do Atendimento': '46181.0', 'Equipe Designada': 'Equipe Alfa', 'Data de Conclusão': '46185.0', 'Responsável pela última atualialização': 'Coordenação', 'Histórico de atualizações': 'Registro legado', responsavelCampo: 'Campo A', dataProgramada: '46182.0', atribuidoPor: 'Coordenação', atribuidoEm: '07/05/2026 09:00:00' },
    { 'Cód. Prédio': 'A01', 'Prédio': 'Bloco A', Quadrante: 'Q1', 'Nº OS': '123', Descrição: 'Trocar lâmpada', 'Status Atual': 'Concluída', Sala: '101', 'Tipo de Área': 'Sala' },
    { 'Cód. Prédio': 'B02', 'Prédio': 'Bloco B', Quadrante: 'Q2', 'Nº OS': 'Sem número', Descrição: 'Vazamento', 'Status Atual': '', Sala: '12', 'Tipo de Área': 'Banheiro' },
    {},
  ]);

  assert.equal(result.orders.length, 3);
  assert.equal(result.skippedEmptyRows, 1);
  assert.deepEqual(result.orders.map((order) => order.legacyKey), ['os:123:1', 'os:123:2', 'row:3']);
  assert.deepEqual(result.orders.map((order) => order.status), ['concluida', 'concluida', 'pendente']);
  assert.equal(result.orders[2].sourceNumber, null);
  assert.deepEqual(result.orders[0], {
    legacyKey: 'os:123:1', sourceNumber: '123', facilityCode: 'A01', description: 'Trocar lâmpada',
    location: '101', category: 'Elétrica ou Iluminação', requester: 'Unidade A', originalStatus: 'Aberta',
    serviceRequestNumber: 'SC-9', serviceRequestStatus: 'Entregue', serviceRequestValueCents: 97087,
    sourceCreatedAt: '2024-05-07T11:10:09', sourceStatus: 'Concluída', status: 'concluida',
    serviceStartedAt: '2026-06-08', team: 'Equipe Alfa', concludedAt: '2026-06-12',
    lastUpdatedBy: 'Coordenação', legacyHistory: 'Registro legado', fieldResponsible: 'Campo A',
    scheduledDate: '2026-06-09', assignedBy: 'Coordenação', legacyAssignedAt: '2026-05-07T09:00:00',
  });
  assert.deepEqual(result.facilities, [
    { sourceCode: 'A01', name: 'Bloco A', quadrant: 'Q1' },
    { sourceCode: 'B02', name: 'Bloco B', quadrant: 'Q2' },
  ]);
});
