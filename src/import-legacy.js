import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { normalizeLegacyOrders } from './legacy-import.js';
import { readXlsxSheet } from './xlsx-reader.js';

export function importLegacyXlsx({ repository, filename, now = new Date().toISOString() }) {
  const sheet = readXlsxSheet(filename, 'Ordens de Serviço');
  const normalized = normalizeLegacyOrders(sheet.rows);
  const facilities = new Map();
  for (const facility of normalized.facilities) facilities.set(facility.sourceCode, repository.upsertFacility(facility));
  for (const order of normalized.orders) {
    repository.upsertWorkOrder({
      legacyKey: order.legacyKey, sourceNumber: order.sourceNumber,
      facilityId: facilities.get(order.facilityCode).id, description: order.description, sourceStatus: order.sourceStatus,
    });
  }
  const report = { rowsRead: sheet.rows.length, facilities: normalized.facilities.length, workOrders: normalized.orders.length };
  repository.recordImportRun({ sourceName: basename(filename), sourceSha256: createHash('sha256').update(readFileSync(filename)).digest('hex'), report, createdAt: now });
  return report;
}
