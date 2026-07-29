function clean(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function normalizeStatus(value) {
  const text = clean(value).normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  if (!text) return 'pendente';
  if (text.includes('conclu')) return 'concluida';
  if (text.includes('atend') || text.includes('execu')) return 'em_atendimento';
  if (text.includes('cancel')) return 'cancelada';
  return 'pendente';
}

function sourceNumber(value) {
  const text = clean(value);
  return !text || text.toLowerCase() === 'sem numero' || text.toLowerCase() === 'sem número' ? null : text;
}

function dateParts(value, dateOnly = false) {
  const text = clean(value);
  if (!text) return null;
  const serial = Number(text);
  if (Number.isFinite(serial) && serial > 20_000 && serial < 100_000) {
    const date = new Date(Date.UTC(1899, 11, 30) + Math.round(serial * 86_400_000));
    return dateOnly ? date.toISOString().slice(0, 10) : date.toISOString().slice(0, 19);
  }
  const local = text.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (local) {
    const [, day, month, year, hour = '00', minute = '00', second = '00'] = local;
    return dateOnly ? `${year}-${month}-${day}` : `${year}-${month}-${day}T${hour}:${minute}:${second}`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(text) && Number(text.slice(0, 4)) >= 1900) return text;
  const parsed = new Date(text);
  if (!Number.isNaN(parsed.valueOf())) return dateOnly ? parsed.toISOString().slice(0, 10) : parsed.toISOString().slice(0, 19);
  return null;
}

function moneyCents(value) {
  const normalized = clean(value).replace(/\s/g, '').replace(/^R\$/i, '').replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(',', '.');
  if (!normalized) return null;
  const amount = Number(normalized);
  return Number.isFinite(amount) ? Math.round(amount * 100) : null;
}

export function normalizeLegacyOrders(rows) {
  const facilities = new Map();
  const occurrences = new Map();
  const indexed = rows.map((row, index) => ({ row, index }));
  const populated = indexed.filter(({ row }) => Object.values(row).some((value) => clean(value)));
  const emptyLegacyKeys = indexed.filter(({ row }) => !Object.values(row).some((value) => clean(value))).map(({ index }) => `row:${index + 1}`);
  const orders = populated.map(({ row, index }) => {
    const code = clean(row['Cód. Prédio'] ?? row['Cód.\nPrédio']);
    const name = clean(row.Prédio) || code || 'Edificação não identificada';
    const quadrant = clean(row.Quadrante) || null;
    const facilityCode = code || `legacy-building:${name.toLowerCase()}`;
    if (!facilities.has(facilityCode)) facilities.set(facilityCode, { sourceCode: facilityCode, name, quadrant });
    const number = sourceNumber(row['Nº OS']);
    const occurrence = number ? (occurrences.get(number) ?? 0) + 1 : null;
    if (number) occurrences.set(number, occurrence);
    return {
      legacyKey: number ? `os:${number}:${occurrence}` : `row:${index + 1}`,
      sourceNumber: number,
      facilityCode,
      description: clean(row.Descrição) || 'Descrição não informada na fonte legada',
      location: clean(row.Sala) || null,
      category: clean(row['Tipo de Área']) || null,
      requester: clean(row.Solicitante) || null,
      originalStatus: clean(row['Status Original']) || null,
      serviceRequestNumber: clean(row['SC Nº']) || null,
      serviceRequestStatus: clean(row['SC Status']) || null,
      serviceRequestValueCents: moneyCents(row['SC Valor (R$)']),
      sourceCreatedAt: dateParts(row['Criado em']),
      sourceStatus: clean(row['Status Atual']) || null,
      status: normalizeStatus(row['Status Atual']),
      serviceStartedAt: dateParts(row['Início do Atendimento'], true),
      team: clean(row['Equipe Designada']) || null,
      concludedAt: dateParts(row['Data de Conclusão'], true),
      lastUpdatedBy: clean(row['Responsável pela última atualialização']) || null,
      legacyHistory: clean(row['Histórico de atualizações']) || null,
      fieldResponsible: clean(row.responsavelCampo) || null,
      scheduledDate: dateParts(row.dataProgramada, true),
      assignedBy: clean(row.atribuidoPor) || null,
      legacyAssignedAt: dateParts(row.atribuidoEm),
    };
  });
  return { facilities: [...facilities.values()], orders, skippedEmptyRows: emptyLegacyKeys.length, emptyLegacyKeys };
}
