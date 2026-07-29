import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { normalizeLegacyOrders } from './legacy-import.js';
import { readXlsxSheet } from './xlsx-reader.js';

export function importLegacyXlsx({ repository, filename, now = new Date().toISOString() }) {
  const sheet = readXlsxSheet(filename, 'Ordens de Serviço');
  const normalized = normalizeLegacyOrders(sheet.rows);
  const sourceSha256 = createHash('sha256').update(readFileSync(filename)).digest('hex');
  return repository.transaction(() => {
    const placeholdersRemoved = repository.deleteLegacyPlaceholderWorkOrders(normalized.emptyLegacyKeys);
    const facilities = new Map();
    for (const facility of normalized.facilities) facilities.set(facility.sourceCode, repository.upsertFacility(facility));
    for (const order of normalized.orders) {
      const { facilityCode, status: _normalizedStatus, ...fields } = order;
      repository.upsertWorkOrder({ ...fields, facilityId: facilities.get(facilityCode).id });
    }
    const report = {
      rowsRead: sheet.rows.length,
      rowsSkippedEmpty: normalized.skippedEmptyRows,
      placeholdersRemoved,
      facilities: normalized.facilities.length,
      workOrders: normalized.orders.length,
    };
    const sourceName = basename(filename);
    repository.recordImportRun({ sourceName, sourceSha256, report, createdAt: now });
    repository.insertAudit({ action: 'legacy.import.completed', detailJson: JSON.stringify({ sourceName, sourceSha256, report }), createdAt: now });
    return report;
  });
}
