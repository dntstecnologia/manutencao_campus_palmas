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

export function normalizeLegacyOrders(rows) {
  const facilities = new Map();
  const occurrences = new Map();
  const orders = rows.map((row, index) => {
    const code = clean(row['Cód.\nPrédio']);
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
      sourceStatus: clean(row['Status Atual']) || null,
      status: normalizeStatus(row['Status Atual']),
    };
  });
  return { facilities: [...facilities.values()], orders };
}
