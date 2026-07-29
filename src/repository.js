import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

function asNumber(value) {
  return typeof value === 'bigint' ? Number(value) : value;
}

function asIsoTimestamp(value) {
  const timestamp = String(value);
  return timestamp.includes('T') ? timestamp : `${timestamp.replace(' ', 'T')}Z`;
}

function migrateLegacyUserRoles(db) {
  const schema = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").get()?.sql;
  if (!schema || schema.includes('pucmpe')) return;

  db.exec(`
    PRAGMA foreign_keys = OFF;
    BEGIN;
    CREATE TABLE users_migrated (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('administrador','encarregado','pucmpe','campo','visualizador')),
      status TEXT NOT NULL CHECK (status IN ('pending','active','blocked')),
      created_at TEXT NOT NULL
    );
    INSERT INTO users_migrated (id, name, email, password_hash, role, status, created_at)
      SELECT id, name, email, password_hash, role, status, created_at FROM users;
    DROP TABLE users;
    ALTER TABLE users_migrated RENAME TO users;
    COMMIT;
    PRAGMA foreign_keys = ON;
  `);
}

function migrateCompletionLocation(db) {
  const columns = db.prepare('PRAGMA table_info(work_order_completions)').all().map((column) => column.name);
  if (!columns.includes('latitude')) db.exec('ALTER TABLE work_order_completions ADD COLUMN latitude REAL');
  if (!columns.includes('longitude')) db.exec('ALTER TABLE work_order_completions ADD COLUMN longitude REAL');
  if (!columns.includes('accuracy_meters')) db.exec('ALTER TABLE work_order_completions ADD COLUMN accuracy_meters REAL');
  if (!columns.includes('location_captured_at')) db.exec('ALTER TABLE work_order_completions ADD COLUMN location_captured_at TEXT');
}

const WORK_ORDER_EXTRA_COLUMNS = {
  location: 'TEXT', category: 'TEXT', requester: 'TEXT', original_status: 'TEXT',
  service_request_number: 'TEXT', service_request_status: 'TEXT', service_request_value_cents: 'INTEGER',
  source_created_at: 'TEXT', service_started_at: 'TEXT', team: 'TEXT', concluded_at: 'TEXT',
  last_updated_by: 'TEXT', legacy_history: 'TEXT', field_responsible: 'TEXT', scheduled_date: 'TEXT',
  assigned_by: 'TEXT', legacy_assigned_at: 'TEXT', edited_fields_json: "TEXT NOT NULL DEFAULT '[]'",
};

function migrateWorkOrderFields(db) {
  const columns = new Set(db.prepare('PRAGMA table_info(work_orders)').all().map((column) => column.name));
  for (const [name, type] of Object.entries(WORK_ORDER_EXTRA_COLUMNS)) {
    if (!columns.has(name)) db.exec(`ALTER TABLE work_orders ADD COLUMN ${name} ${type}`);
  }
}

const normalizeWorkflowStatus = (value) => String(value ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().toLowerCase();

const WORK_ORDER_SELECT = `SELECT work_orders.id, work_orders.legacy_key AS legacyKey, work_orders.source_number AS sourceNumber,
  work_orders.facility_id AS facilityId, facilities.source_code AS facilityCode, facilities.name AS facilityName, facilities.quadrant,
  work_orders.description, work_orders.source_status AS sourceStatus, work_orders.original_status AS originalStatus,
  work_orders.location, work_orders.category, work_orders.requester, work_orders.service_request_number AS serviceRequestNumber,
  work_orders.service_request_status AS serviceRequestStatus, work_orders.service_request_value_cents AS serviceRequestValueCents,
  work_orders.source_created_at AS sourceCreatedAt, work_orders.service_started_at AS serviceStartedAt, work_orders.team,
  work_orders.concluded_at AS concludedAt, work_orders.last_updated_by AS lastUpdatedBy, work_orders.legacy_history AS legacyHistory,
  work_orders.field_responsible AS fieldResponsible, work_orders.scheduled_date AS scheduledDate,
  work_orders.assigned_by AS assignedBy, work_orders.legacy_assigned_at AS legacyAssignedAt
  FROM work_orders LEFT JOIN facilities ON facilities.id = work_orders.facility_id`;

export function createRepository({ filename }) {
  let db;
  const mapUser = (row) => row && { ...row, id: asNumber(row.id) };
  const mapOrder = (row) => row && { ...row, id: asNumber(row.id), facilityId: row.facilityId == null ? null : asNumber(row.facilityId) };
  let transactionDepth = 0;
  const runTransaction = (operation) => {
    const depth = transactionDepth;
    const savepoint = `repository_tx_${depth}`;
    transactionDepth += 1;
    if (depth === 0) db.exec('BEGIN IMMEDIATE');
    else db.exec(`SAVEPOINT ${savepoint}`);
    try {
      const result = operation();
      if (depth === 0) db.exec('COMMIT');
      else db.exec(`RELEASE SAVEPOINT ${savepoint}`);
      return result;
    } catch (error) {
      if (depth === 0) db.exec('ROLLBACK');
      else {
        db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        db.exec(`RELEASE SAVEPOINT ${savepoint}`);
      }
      throw error;
    } finally {
      transactionDepth -= 1;
    }
  };

  return {
    initialize() {
      mkdirSync(dirname(filename), { recursive: true });
      db = new DatabaseSync(filename);
      db.exec(`
        PRAGMA foreign_keys = ON;
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          email TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('administrador','encarregado','pucmpe','campo','visualizador')),
          status TEXT NOT NULL CHECK (status IN ('pending','active','blocked')),
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sessions (
          token_hash TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id),
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          revoked_at TEXT
        );
        CREATE TABLE IF NOT EXISTS login_failures (
          throttle_key TEXT PRIMARY KEY,
          attempt_count INTEGER NOT NULL,
          first_attempt_at TEXT NOT NULL,
          last_attempt_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS facilities (
          id INTEGER PRIMARY KEY,
          source_code TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          quadrant TEXT,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS work_orders (
          id INTEGER PRIMARY KEY,
          legacy_key TEXT NOT NULL UNIQUE,
          source_number TEXT,
          facility_id INTEGER REFERENCES facilities(id),
          description TEXT NOT NULL,
          source_status TEXT,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS work_order_assignments (
          work_order_id INTEGER NOT NULL REFERENCES work_orders(id),
          user_id INTEGER NOT NULL REFERENCES users(id),
          status TEXT NOT NULL CHECK (status IN ('atribuida','aceita','concluida')) DEFAULT 'atribuida',
          assigned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          accepted_at TEXT,
          completed_at TEXT,
          PRIMARY KEY (work_order_id, user_id)
        );
        CREATE TABLE IF NOT EXISTS material_surveys (
          id INTEGER PRIMARY KEY,
          work_order_id INTEGER NOT NULL REFERENCES work_orders(id),
          actor_user_id INTEGER NOT NULL REFERENCES users(id),
          inspection_note TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'aguardando_orcamento',
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS budget_proposals (
          id INTEGER PRIMARY KEY,
          work_order_id INTEGER NOT NULL REFERENCES work_orders(id),
          version INTEGER NOT NULL,
          author_user_id INTEGER NOT NULL REFERENCES users(id),
          total_cents INTEGER,
          notes TEXT NOT NULL,
          attachment_keys_json TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('rascunho','em_analise','ajustes_solicitados','aprovada','reprovada')),
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(work_order_id, version)
        );
        CREATE TABLE IF NOT EXISTS budget_reviews (
          id INTEGER PRIMARY KEY,
          proposal_id INTEGER NOT NULL REFERENCES budget_proposals(id),
          reviewer_user_id INTEGER NOT NULL REFERENCES users(id),
          decision TEXT NOT NULL CHECK (decision IN ('aprovada','reprovada','ajustes_solicitados')),
          comment TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS material_survey_items (
          id INTEGER PRIMARY KEY,
          survey_id INTEGER NOT NULL REFERENCES material_surveys(id),
          kind TEXT NOT NULL CHECK (kind IN ('material','ferramenta_equipamento','servico_terceirizado')),
          description TEXT NOT NULL,
          quantity REAL NOT NULL,
          unit TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS work_order_completions (
          work_order_id INTEGER PRIMARY KEY REFERENCES work_orders(id),
          actor_user_id INTEGER NOT NULL REFERENCES users(id),
          execution_note TEXT NOT NULL,
          evidence_json TEXT NOT NULL,
          latitude REAL,
          longitude REAL,
          accuracy_meters REAL,
          location_captured_at TEXT,
          completed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS private_uploads (
          id INTEGER PRIMARY KEY,
          work_order_id INTEGER NOT NULL REFERENCES work_orders(id),
          actor_user_id INTEGER NOT NULL REFERENCES users(id),
          storage_key TEXT NOT NULL UNIQUE,
          filename TEXT NOT NULL,
          content_type TEXT NOT NULL,
          byte_size INTEGER NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS audit_events (
          id INTEGER PRIMARY KEY,
          action TEXT NOT NULL,
          actor_user_id INTEGER REFERENCES users(id),
          target_user_id INTEGER REFERENCES users(id),
          work_order_id INTEGER REFERENCES work_orders(id),
          detail_json TEXT,
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS import_runs (
          id INTEGER PRIMARY KEY,
          source_name TEXT NOT NULL,
          source_sha256 TEXT NOT NULL,
          report_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
      `);
      migrateLegacyUserRoles(db);
      migrateCompletionLocation(db);
      migrateWorkOrderFields(db);
    },

    countUsers() { return Number(db.prepare('SELECT COUNT(*) AS count FROM users').get().count); },
    countWorkOrders() { return Number(db.prepare('SELECT COUNT(*) AS count FROM work_orders').get().count); },
    transaction(operation) { return runTransaction(operation); },
    deleteLegacyPlaceholderWorkOrders(legacyKeys = []) {
      if (!legacyKeys.length) return 0;
      const placeholders = legacyKeys.map(() => '?').join(', ');
      return Number(db.prepare(`DELETE FROM work_orders
        WHERE legacy_key IN (${placeholders}) AND source_number IS NULL
          AND description = 'Descrição não informada na fonte legada'`).run(...legacyKeys).changes);
    },
    listAudit() { return db.prepare('SELECT * FROM audit_events ORDER BY id').all().map((row) => ({ ...row, id: asNumber(row.id) })); },
    listUsers() {
      return db.prepare('SELECT id, name, email, role, status, created_at AS createdAt FROM users ORDER BY created_at ASC').all().map(mapUser);
    },
    findSessionUser(tokenHash, now) {
      return mapUser(db.prepare(`SELECT users.id, users.name, users.email, users.password_hash AS passwordHash, users.role, users.status, users.created_at AS createdAt
        FROM sessions JOIN users ON users.id = sessions.user_id
        WHERE sessions.token_hash = ? AND sessions.revoked_at IS NULL AND sessions.expires_at > ? AND users.status = 'active'`).get(tokenHash, now));
    },

    isLoginThrottled({ throttleKey, cutoff, limit }) {
      const sql = 'SELECT attempt_count AS attemptCount FROM login_failures WHERE throttle_key = ? AND last_attempt_at >= ?';
      const row = db.prepare(sql).get(throttleKey, cutoff);
      return Boolean(row) && asNumber(row.attemptCount) >= limit;
    },
    recordLoginFailure({ throttleKey, cutoff, now }) {
      const sql = `INSERT INTO login_failures (throttle_key, attempt_count, first_attempt_at, last_attempt_at) VALUES (?, 1, ?, ?)
        ON CONFLICT(throttle_key) DO UPDATE SET attempt_count = CASE WHEN login_failures.last_attempt_at < ? THEN 1 ELSE login_failures.attempt_count + 1 END,
          first_attempt_at = CASE WHEN login_failures.last_attempt_at < ? THEN excluded.first_attempt_at ELSE login_failures.first_attempt_at END,
          last_attempt_at = excluded.last_attempt_at`;
      db.prepare(sql).run(throttleKey, now, now, cutoff, cutoff);
    },
    clearLoginFailures(throttleKey) {
      db.prepare('DELETE FROM login_failures WHERE throttle_key = ?').run(throttleKey);
    },
    findUserByEmail(email) {
      return mapUser(db.prepare(`SELECT id, name, email, password_hash AS passwordHash, role, status, created_at AS createdAt FROM users WHERE email = ?`).get(email));
    },
    insertUser(user) {
      const result = db.prepare('INSERT INTO users (name, email, password_hash, role, status, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(user.name, user.email, user.passwordHash, user.role, user.status, user.createdAt);
      return this.findUserById(asNumber(result.lastInsertRowid));
    },
    findUserById(id) {
      return mapUser(db.prepare(`SELECT id, name, email, password_hash AS passwordHash, role, status, created_at AS createdAt FROM users WHERE id = ?`).get(id));
    },
    updateUserAccess(id, { role, status }) {
      db.prepare('UPDATE users SET role = ?, status = ? WHERE id = ?').run(role, status, id);
      return this.findUserById(id);
    },
    createSession(session) {
      db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(session.tokenHash, session.userId, session.createdAt, session.expiresAt);
    },
    revokeSession(tokenHash, now) {
      return db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL').run(now, tokenHash).changes === 1;
    },
    insertAudit(event) {
      db.prepare('INSERT INTO audit_events (action, actor_user_id, target_user_id, work_order_id, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(event.action, event.actorUserId ?? null, event.targetUserId ?? null, event.workOrderId ?? null, event.detailJson ?? null, event.createdAt);
    },
    insertPrivateUpload({ workOrderId, actorUserId, storageKey, filename, contentType, size, createdAt }) {
      db.prepare('INSERT INTO private_uploads (work_order_id, actor_user_id, storage_key, filename, content_type, byte_size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(workOrderId, actorUserId, storageKey, filename, contentType, size, createdAt);
      return { storageKey, filename, contentType, size };
    },
    getPrivateUploadUsage({ workOrderId, actorUserId }) {
      const scoped = db.prepare('SELECT COUNT(*) AS fileCount, COALESCE(SUM(byte_size), 0) AS totalBytes FROM private_uploads WHERE work_order_id = ? AND actor_user_id = ?').get(workOrderId, actorUserId);
      const global = db.prepare('SELECT COALESCE(SUM(byte_size), 0) AS totalBytes FROM private_uploads').get();
      return { fileCount: asNumber(scoped.fileCount), totalBytes: asNumber(scoped.totalBytes), globalBytes: asNumber(global.totalBytes) };
    },
    recordPrivateUpload({ workOrderId, actorUserId, storageKey, filename, contentType, size, createdAt, limits }) {
      return this.transaction(() => {
        const assignment = db.prepare(`SELECT work_orders.source_status AS sourceStatus
          FROM work_order_assignments JOIN work_orders ON work_orders.id = work_order_assignments.work_order_id
          WHERE work_order_assignments.work_order_id = ? AND work_order_assignments.user_id = ?`).get(workOrderId, actorUserId);
        if (!assignment) return { accepted: false, reason: 'forbidden' };
        if (['concluida', 'cancelada'].includes(normalizeWorkflowStatus(assignment.sourceStatus))) return { accepted: false, reason: 'closed' };
        const scoped = db.prepare('SELECT COUNT(*) AS fileCount, COALESCE(SUM(byte_size), 0) AS totalBytes FROM private_uploads WHERE work_order_id = ? AND actor_user_id = ?').get(workOrderId, actorUserId);
        const global = db.prepare('SELECT COALESCE(SUM(byte_size), 0) AS totalBytes FROM private_uploads').get();
        if (asNumber(scoped.fileCount) >= limits.maxFilesPerActorWorkOrder || asNumber(scoped.totalBytes) + size > limits.maxBytesPerActorWorkOrder || asNumber(global.totalBytes) + size > limits.maxGlobalBytes) return { accepted: false, reason: 'quota' };
        const evidence = this.insertPrivateUpload({ workOrderId, actorUserId, storageKey, filename, contentType, size, createdAt });
        this.insertAudit({ action: 'evidence.uploaded', actorUserId, workOrderId, detailJson: JSON.stringify({ storageKey, contentType, size }), createdAt });
        return { accepted: true, evidence };
      });
    },
    privateUploadsBelongTo({ workOrderId, actorUserId, storageKeys }) {
      if (!storageKeys.length) return false;
      const placeholders = storageKeys.map(() => '?').join(', ');
      const row = db.prepare(`SELECT COUNT(*) AS count FROM private_uploads WHERE work_order_id = ? AND actor_user_id = ? AND storage_key IN (${placeholders})`).get(workOrderId, actorUserId, ...storageKeys);
      return asNumber(row.count) === new Set(storageKeys).size;
    },
    listPrivateUploads(workOrderId) {
      return db.prepare('SELECT storage_key AS storageKey, filename, content_type AS contentType, byte_size AS size FROM private_uploads WHERE work_order_id = ? ORDER BY id ASC').all(workOrderId)
        .map((row) => ({ ...row, size: asNumber(row.size) }));
    },
    recordImportRun({ sourceName, sourceSha256, report, createdAt }) {
      const result = db.prepare('INSERT INTO import_runs (source_name, source_sha256, report_json, created_at) VALUES (?, ?, ?, ?)')
        .run(sourceName, sourceSha256, JSON.stringify(report), createdAt);
      return { id: asNumber(result.lastInsertRowid), sourceName, sourceSha256, report, createdAt };
    },
    bootstrapAdmin({ name, email, passwordHash, now }) {
      if (this.countUsers() !== 0) return null;
      const result = db.prepare("INSERT INTO users (name, email, password_hash, role, status, created_at) VALUES (?, ?, ?, 'administrador', 'active', ?)")
        .run(name, email.trim().toLowerCase(), passwordHash, now);
      const user = this.findUserById(asNumber(result.lastInsertRowid));
      this.insertAudit({ action: 'user.bootstrap_admin', actorUserId: user.id, targetUserId: user.id, createdAt: now });
      return user;
    },
    upsertFacility({ sourceCode, name, quadrant = null }) {
      db.prepare(`INSERT INTO facilities (source_code, name, quadrant) VALUES (?, ?, ?)
        ON CONFLICT(source_code) DO UPDATE SET name=excluded.name, quadrant=excluded.quadrant, updated_at=CURRENT_TIMESTAMP`).run(sourceCode, name, quadrant);
      const row = db.prepare('SELECT id, source_code AS sourceCode, name, quadrant FROM facilities WHERE source_code = ?').get(sourceCode);
      return { ...row, id: asNumber(row.id) };
    },
    upsertWorkOrder({
      legacyKey, sourceNumber = null, facilityId = null, description, sourceStatus = null, originalStatus = null,
      location = null, category = null, requester = null, serviceRequestNumber = null, serviceRequestStatus = null,
      serviceRequestValueCents = null, sourceCreatedAt = null, serviceStartedAt = null, team = null, concludedAt = null,
      lastUpdatedBy = null, legacyHistory = null, fieldResponsible = null, scheduledDate = null, assignedBy = null,
      legacyAssignedAt = null,
    }) {
      db.prepare(`INSERT INTO work_orders (legacy_key, source_number, facility_id, description, source_status, original_status,
        location, category, requester, service_request_number, service_request_status, service_request_value_cents,
        source_created_at, service_started_at, team, concluded_at, last_updated_by, legacy_history, field_responsible,
        scheduled_date, assigned_by, legacy_assigned_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(legacy_key) DO UPDATE SET source_number=excluded.source_number, facility_id=excluded.facility_id,
          description=work_orders.description, source_status=work_orders.source_status, original_status=excluded.original_status,
          location=CASE WHEN instr(work_orders.edited_fields_json, '"location"') > 0 THEN work_orders.location ELSE excluded.location END,
          category=CASE WHEN instr(work_orders.edited_fields_json, '"category"') > 0 THEN work_orders.category ELSE excluded.category END,
          requester=CASE WHEN instr(work_orders.edited_fields_json, '"requester"') > 0 THEN work_orders.requester ELSE excluded.requester END,
          service_request_number=excluded.service_request_number, service_request_status=excluded.service_request_status,
          service_request_value_cents=excluded.service_request_value_cents, source_created_at=excluded.source_created_at,
          service_started_at=CASE WHEN instr(work_orders.edited_fields_json, '"serviceStartedAt"') > 0 THEN work_orders.service_started_at ELSE excluded.service_started_at END,
          team=CASE WHEN instr(work_orders.edited_fields_json, '"team"') > 0 THEN work_orders.team ELSE excluded.team END,
          concluded_at=CASE WHEN instr(work_orders.edited_fields_json, '"concludedAt"') > 0 THEN work_orders.concluded_at ELSE excluded.concluded_at END,
          last_updated_by=CASE WHEN work_orders.edited_fields_json <> '[]' THEN work_orders.last_updated_by ELSE excluded.last_updated_by END, legacy_history=excluded.legacy_history,
          field_responsible=excluded.field_responsible, scheduled_date=excluded.scheduled_date,
          assigned_by=excluded.assigned_by, legacy_assigned_at=excluded.legacy_assigned_at, updated_at=CURRENT_TIMESTAMP`)
        .run(legacyKey, sourceNumber, facilityId, description, sourceStatus, originalStatus, location, category, requester,
          serviceRequestNumber, serviceRequestStatus, serviceRequestValueCents, sourceCreatedAt, serviceStartedAt, team,
          concludedAt, lastUpdatedBy, legacyHistory, fieldResponsible, scheduledDate, assignedBy, legacyAssignedAt);
      return this.getWorkOrderByLegacyKey(legacyKey);
    },
    createWorkOrder({ description, sourceStatus = 'OS Aberta', sourceNumber = null, ...fields }) {
      const legacyKey = `manual:${randomUUID()}`;
      return this.upsertWorkOrder({ legacyKey, sourceNumber, description, sourceStatus, ...fields });
    },
    listWorkOrders({ query = '' } = {}) {
      const rows = db.prepare(`${WORK_ORDER_SELECT} ORDER BY work_orders.id ASC`).all().map(mapOrder);
      const term = String(query).normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
      return term ? rows.filter((row) => [row.sourceNumber, row.description, row.facilityName, row.quadrant, row.location, row.category, row.requester, row.team].some((value) => String(value ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().includes(term))) : rows;
    },
    assignWorkOrder({ workOrderId, userId }) {
      db.prepare(`INSERT INTO work_order_assignments (work_order_id, user_id, status) VALUES (?, ?, 'atribuida')
        ON CONFLICT(work_order_id, user_id) DO NOTHING`).run(workOrderId, userId);
    },
    acceptWorkOrderAssignment({ workOrderId, userId }) {
      const result = db.prepare("UPDATE work_order_assignments SET status = 'aceita', accepted_at = CURRENT_TIMESTAMP WHERE work_order_id = ? AND user_id = ? AND status = 'atribuida'").run(workOrderId, userId);
      return result.changes === 1 ? { workOrderId: Number(workOrderId), status: 'aceita' } : null;
    },
    listAssignedWorkOrders(userId) {
      return db.prepare(`SELECT work_orders.id, work_orders.source_number AS sourceNumber, work_orders.description, work_orders.source_status AS sourceStatus, work_order_assignments.status AS assignmentStatus
        FROM work_order_assignments JOIN work_orders ON work_orders.id = work_order_assignments.work_order_id WHERE work_order_assignments.user_id = ? ORDER BY work_order_assignments.assigned_at DESC`).all(userId).map((row) => ({ ...row, id: asNumber(row.id) }));
    },
    createMaterialSurvey({ workOrderId, actorUserId, inspectionNote, items }) {
      return this.transaction(() => {
        const assignment = db.prepare("SELECT 1 FROM work_order_assignments WHERE work_order_id = ? AND user_id = ? AND status = 'aceita'").get(workOrderId, actorUserId);
        if (!assignment) return null;
        const result = db.prepare("INSERT INTO material_surveys (work_order_id, actor_user_id, inspection_note, status) VALUES (?, ?, ?, 'aguardando_orcamento')").run(workOrderId, actorUserId, inspectionNote);
        const surveyId = Number(result.lastInsertRowid);
        const addItem = db.prepare('INSERT INTO material_survey_items (survey_id, kind, description, quantity, unit) VALUES (?, ?, ?, ?, ?)');
        for (const item of items) addItem.run(surveyId, item.kind, item.description, item.quantity, item.unit);
        db.prepare("UPDATE work_orders SET source_status = 'aguardando_orcamento', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(workOrderId);
        return { id: surveyId, status: 'aguardando_orcamento' };
      });
    },
    createBudgetProposal({ workOrderId, authorUserId, totalCents = null, notes, attachmentKeys = [] }) {
      const version = Number(db.prepare('SELECT COALESCE(MAX(version), 0) + 1 AS version FROM budget_proposals WHERE work_order_id = ?').get(workOrderId).version);
      db.prepare("INSERT INTO budget_proposals (work_order_id, version, author_user_id, total_cents, notes, attachment_keys_json, status) VALUES (?, ?, ?, ?, ?, ?, 'em_analise')").run(workOrderId, version, authorUserId, totalCents, notes, JSON.stringify(attachmentKeys));
      return { version, status: 'em_analise' };
    },
    listBudgetProposals(workOrderId) {
      return db.prepare(`SELECT version, status, total_cents AS totalCents, created_at AS createdAt
        FROM budget_proposals WHERE work_order_id = ? ORDER BY version ASC`).all(workOrderId)
        .map((row) => ({ ...row, version: asNumber(row.version), totalCents: row.totalCents == null ? null : asNumber(row.totalCents), createdAt: asIsoTimestamp(row.createdAt) }));
    },
    getBudgetProposal({ workOrderId, version }) {
      const proposal = db.prepare(`SELECT version, author_user_id AS authorUserId, total_cents AS totalCents, notes,
        attachment_keys_json AS attachmentKeysJson, status, created_at AS createdAt
        FROM budget_proposals WHERE work_order_id = ? AND version = ?`).get(workOrderId, version);
      if (!proposal) return null;
      const reviews = db.prepare(`SELECT reviewer_user_id AS reviewerUserId, decision, comment, created_at AS createdAt
        FROM budget_reviews WHERE proposal_id = (SELECT id FROM budget_proposals WHERE work_order_id = ? AND version = ?)
        ORDER BY id ASC`).all(workOrderId, version).map((row) => ({ ...row, reviewerUserId: asNumber(row.reviewerUserId), createdAt: asIsoTimestamp(row.createdAt) }));
      const { attachmentKeysJson, ...budget } = proposal;
      return {
        ...budget,
        version: asNumber(proposal.version),
        authorUserId: asNumber(proposal.authorUserId),
        totalCents: proposal.totalCents == null ? null : asNumber(proposal.totalCents),
        createdAt: asIsoTimestamp(proposal.createdAt),
        attachmentKeys: JSON.parse(proposal.attachmentKeysJson),
        reviews,
      };
    },
    reviewBudgetProposal({ workOrderId, version, reviewerUserId, decision, comment }) {
      return this.transaction(() => {
        const proposal = db.prepare('SELECT id FROM budget_proposals WHERE work_order_id = ? AND version = ?').get(workOrderId, version);
        if (!proposal) return null;
        db.prepare('INSERT INTO budget_reviews (proposal_id, reviewer_user_id, decision, comment) VALUES (?, ?, ?, ?)').run(proposal.id, reviewerUserId, decision, comment);
        db.prepare('UPDATE budget_proposals SET status = ? WHERE id = ?').run(decision, proposal.id);
        if (decision === 'aprovada') db.prepare("UPDATE work_orders SET source_status = 'aguardando_aquisicao', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(workOrderId);
        return { version: Number(version), status: decision };
      });
    },
    hasAcceptedWorkOrderAssignment({ workOrderId, userId }) {
      return Boolean(db.prepare("SELECT 1 FROM work_order_assignments WHERE work_order_id = ? AND user_id = ? AND status = 'aceita'").get(workOrderId, userId));
    },
    completeWorkOrder({ workOrderId, actorUserId, executionNote, evidence = [], location, completedAt = new Date().toISOString() }) {
      return this.transaction(() => {
        const assignment = db.prepare(`SELECT work_orders.source_status AS sourceStatus FROM work_order_assignments
          JOIN work_orders ON work_orders.id = work_order_assignments.work_order_id
          WHERE work_order_assignments.work_order_id = ? AND work_order_assignments.user_id = ? AND work_order_assignments.status = 'aceita'`).get(workOrderId, actorUserId);
        if (!assignment) return null;
        const status = normalizeWorkflowStatus(assignment.sourceStatus);
        if (['concluida', 'cancelada', 'aguardando_orcamento', 'aguardando_aquisicao'].includes(status)) return null;
        db.prepare('INSERT INTO work_order_completions (work_order_id, actor_user_id, execution_note, evidence_json, latitude, longitude, accuracy_meters, location_captured_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(workOrderId, actorUserId, executionNote, JSON.stringify(evidence), location.latitude, location.longitude, location.accuracyMeters, location.capturedAt);
        db.prepare("UPDATE work_order_assignments SET status = 'concluida', completed_at = ? WHERE work_order_id = ?").run(completedAt, workOrderId);
        db.prepare("UPDATE work_orders SET source_status = 'concluida', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(workOrderId);
        return { workOrderId: Number(workOrderId), location };
      });
    },
    getFieldProductivityReport({ startDate, endDate }) {
      const personRows = db.prepare(`SELECT users.id AS userId, users.name, COUNT(*) AS completedActivities
        FROM work_order_assignments JOIN users ON users.id = work_order_assignments.user_id
        WHERE users.role = 'campo' AND date(work_order_assignments.completed_at) BETWEEN date(?) AND date(?)
        GROUP BY users.id, users.name ORDER BY completedActivities DESC, users.name ASC`).all(startDate, endDate)
        .map((row) => ({ ...row, userId: asNumber(row.userId), completedActivities: asNumber(row.completedActivities) }));
      const teamRow = db.prepare(`SELECT COUNT(*) AS completedActivities, COUNT(DISTINCT work_order_id) AS completedWorkOrders
        FROM work_order_assignments JOIN users ON users.id = work_order_assignments.user_id
        WHERE users.role = 'campo' AND date(work_order_assignments.completed_at) BETWEEN date(?) AND date(?)`).get(startDate, endDate);
      const weeklyRows = db.prepare(`SELECT date(work_order_assignments.completed_at, 'weekday 0', '-6 days') AS weekStart,
        COUNT(*) AS completedActivities, COUNT(DISTINCT work_order_id) AS completedWorkOrders
        FROM work_order_assignments JOIN users ON users.id = work_order_assignments.user_id
        WHERE users.role = 'campo' AND date(work_order_assignments.completed_at) BETWEEN date(?) AND date(?)
        GROUP BY weekStart`).all(startDate, endDate);
      const totalsByWeek = new Map(weeklyRows.map((row) => [row.weekStart, { completedActivities: asNumber(row.completedActivities), completedWorkOrders: asNumber(row.completedWorkOrders) }]));
      const monday = (date) => { const value = new Date(`${date}T00:00:00.000Z`); value.setUTCDate(value.getUTCDate() - ((value.getUTCDay() + 6) % 7)); return value; };
      const weeks = [];
      for (let cursor = monday(startDate), last = monday(endDate); cursor <= last; cursor.setUTCDate(cursor.getUTCDate() + 7)) {
        const weekStart = cursor.toISOString().slice(0, 10);
        weeks.push({ weekStart, ...(totalsByWeek.get(weekStart) ?? { completedActivities: 0, completedWorkOrders: 0 }) });
      }
      return { period: { startDate, endDate }, people: personRows, team: { completedActivities: asNumber(teamRow.completedActivities), completedWorkOrders: asNumber(teamRow.completedWorkOrders) }, weeks };
    },
    getProductivitySummary(userId) {
      const row = db.prepare("SELECT COUNT(*) AS completedActivities FROM work_order_assignments WHERE user_id = ? AND status = 'concluida'").get(userId);
      return { completedActivities: Number(row.completedActivities) };
    },
    releaseWorkOrderExecution(workOrderId) {
      const result = db.prepare("UPDATE work_orders SET source_status = 'em_atendimento', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND source_status = 'aguardando_aquisicao'").run(workOrderId);
      return result.changes === 1 ? this.getWorkOrder(workOrderId) : null;
    },
    updateWorkOrder(id, fields) {
      const names = {
        sourceNumber: 'source_number', facilityId: 'facility_id', description: 'description', sourceStatus: 'source_status',
        originalStatus: 'original_status', location: 'location', category: 'category', requester: 'requester',
        serviceRequestNumber: 'service_request_number', serviceRequestStatus: 'service_request_status',
        serviceRequestValueCents: 'service_request_value_cents', sourceCreatedAt: 'source_created_at',
        serviceStartedAt: 'service_started_at', team: 'team', concludedAt: 'concluded_at', lastUpdatedBy: 'last_updated_by',
        legacyHistory: 'legacy_history', fieldResponsible: 'field_responsible', scheduledDate: 'scheduled_date',
        assignedBy: 'assigned_by', legacyAssignedAt: 'legacy_assigned_at',
      };
      const entries = Object.entries(fields).filter(([key, value]) => Object.hasOwn(names, key) && value !== undefined);
      if (!entries.length) return this.getWorkOrder(id);
      const operationalFields = new Set(['description', 'sourceStatus', 'location', 'category', 'requester', 'serviceStartedAt', 'team', 'concludedAt']);
      const currentDirty = JSON.parse(db.prepare('SELECT edited_fields_json AS editedFieldsJson FROM work_orders WHERE id = ?').get(id)?.editedFieldsJson ?? '[]');
      const editedFields = [...new Set([...currentDirty, ...entries.map(([key]) => key).filter((key) => operationalFields.has(key))])];
      db.prepare(`UPDATE work_orders SET ${entries.map(([key]) => `${names[key]} = ?`).join(', ')}, edited_fields_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
        .run(...entries.map(([, value]) => value), JSON.stringify(editedFields), id);
      return this.getWorkOrder(id);
    },
    updateWorkOrderWithAudit(id, fields, { action = 'work_order.updated', actorUserId, createdAt }) {
      return this.transaction(() => {
        const before = this.getWorkOrder(id);
        if (!before) return null;
        const after = this.updateWorkOrder(id, fields);
        const changes = {};
        for (const [field, value] of Object.entries(fields)) {
          if (field === 'lastUpdatedBy' || value === undefined || Object.is(before[field], after[field])) continue;
          changes[field] = { before: before[field] ?? null, after: after[field] ?? null };
        }
        this.insertAudit({ action, actorUserId, workOrderId: Number(id), detailJson: JSON.stringify({ changes }), createdAt });
        return after;
      });
    },
    getWorkOrderByLegacyKey(legacyKey) {
      return mapOrder(db.prepare(`${WORK_ORDER_SELECT} WHERE work_orders.legacy_key = ?`).get(legacyKey));
    },
    getWorkOrder(id) {
      return mapOrder(db.prepare(`${WORK_ORDER_SELECT} WHERE work_orders.id = ?`).get(id));
    },
  };
}
