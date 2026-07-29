import { createServer } from 'node:http';
import { chmod, mkdir, readFile, statfs, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createAuthService, AuthError } from './auth-service.js';
import { createRepository } from './repository.js';
import { hashToken } from './security.js';
import { hasValidEvidenceStructure } from './evidence-validator.js';

const LOGIN_PAGE = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Manutenção · Acesso</title><link rel="stylesheet" href="/assets/login.css"></head>
<body><main class="card"><h1>Acesso à manutenção</h1><p>Entre com suas credenciais próprias ou solicite acesso ao administrador.</p><form id="login"><label>E-mail<input name="email" type="email" autocomplete="email" required></label><label>Senha<input name="password" type="password" autocomplete="current-password" required></label><button>Entrar</button></form><button class="secondary" id="show-register" type="button">Solicitar acesso</button><form id="register" hidden><label>Nome completo<input name="name" autocomplete="name" required minlength="3"></label><label>E-mail<input name="email" type="email" autocomplete="email" required></label><label>Senha (mínimo 12 caracteres)<input name="password" type="password" autocomplete="new-password" required minlength="12"></label><button>Enviar solicitação</button></form><p id="message" class="message" role="status"></p></main><script src="/assets/login.js" defer></script></body></html>`;


const STATIC_ASSETS = new Map([
  ['/assets/login.css', { filename: fileURLToPath(new URL('../public/login.css', import.meta.url)), contentType: 'text/css; charset=utf-8' }],
  ['/assets/login.js', { filename: fileURLToPath(new URL('../public/login.js', import.meta.url)), contentType: 'application/javascript; charset=utf-8' }],
  ['/assets/app.css', { filename: fileURLToPath(new URL('../public/app.css', import.meta.url)), contentType: 'text/css; charset=utf-8' }],
  ['/assets/app.js', { filename: fileURLToPath(new URL('../public/app.js', import.meta.url)), contentType: 'application/javascript; charset=utf-8' }],
  ['/assets/campus-map.jpg', { filename: fileURLToPath(new URL('../public/campus-map.jpg', import.meta.url)), contentType: 'image/jpeg' }],
  ['/service-worker.js', { filename: fileURLToPath(new URL('../public/service-worker.js', import.meta.url)), contentType: 'application/javascript; charset=utf-8' }],
]);
const APP_PAGE_PATH = fileURLToPath(new URL('../public/app.html', import.meta.url));

function json(response, status, body, headers = {}) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  response.end(JSON.stringify(body));
}

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 32_768) throw new AuthError('PAYLOAD_TOO_LARGE', 'Solicitação maior que o permitido.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new AuthError('INVALID_JSON', 'Dados inválidos.'); }
}

async function readRaw(request, maxSize) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxSize) throw new AuthError('PAYLOAD_TOO_LARGE', 'Arquivo maior que o permitido.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function isValidDate(value) {
  const date = new Date(`${value}T00:00:00.000Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function normalizeStatus(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().toLowerCase();
}

function workOrderForRole(workOrder, role) {
  if (role !== 'visualizador') return workOrder;
  const { requester: _requester, team: _team, legacyHistory: _legacyHistory, lastUpdatedBy: _lastUpdatedBy,
    fieldResponsible: _fieldResponsible, assignedBy: _assignedBy, legacyAssignedAt: _legacyAssignedAt,
    assignmentStatus: _assignmentStatus, ...safe } = workOrder;
  return safe;
}

export function createHttpServer({
  repository,
  secureCookies = true,
  uploadDirectory = fileURLToPath(new URL('../runtime/private-uploads', import.meta.url)),
  evidenceLimits = { maxFilesPerActorWorkOrder: 20, maxBytesPerActorWorkOrder: 100 * 1024 * 1024, maxGlobalBytes: 2 * 1024 * 1024 * 1024, minimumFreeBytes: 100 * 1024 * 1024 },
}) {
  const auth = createAuthService({ repository });
  const loginKey = (request, email) => hashToken(`${request.socket.remoteAddress ?? 'unknown'}:${String(email).trim().toLowerCase()}`);
  const loginWindow = () => {
    const now = new Date();
    return { now: now.toISOString(), cutoff: new Date(now.valueOf() - 15 * 60 * 1000).toISOString() };
  };
  const sessionToken = (request) => (request.headers.cookie ?? '').split(';').map((part) => part.trim()).find((part) => part.startsWith('manutencao_session='))?.slice('manutencao_session='.length);
  const requireUser = (request) => {
    const token = sessionToken(request);
    const user = token && repository.findSessionUser(hashToken(token), new Date().toISOString());
    if (!user) throw new AuthError('FORBIDDEN', 'Sessão válida necessária.');
    return user;
  };
  const requireAdmin = (request) => {
    const user = requireUser(request);
    if (user.role !== 'administrador') throw new AuthError('FORBIDDEN', 'Acesso administrativo necessário.');
    return user;
  };
  const requireBudgetAccess = (request) => {
    const user = requireUser(request);
    if (!['administrador', 'encarregado', 'pucmpe'].includes(user.role)) throw new AuthError('FORBIDDEN', 'Seu papel não pode acessar orçamentos.');
    return user;
  };
  const requireBudgetReviewer = (request) => {
    const user = requireUser(request);
    if (!['administrador', 'pucmpe'].includes(user.role)) throw new AuthError('FORBIDDEN', 'Seu papel não pode revisar orçamentos.');
    return user;
  };
  const server = createServer(async (request, response) => {
    const headers = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'self'; style-src 'self'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'" };
    try {
      const requestUrl = new URL(request.url, 'http://localhost');
      if (request.method === 'GET' && request.url === '/health') return json(response, 200, { status: 'ok' }, headers);
      if (request.method === 'GET' && requestUrl.pathname === '/api/reports/field-productivity') {
        const actor = requireUser(request);
        const startDate = String(requestUrl.searchParams.get('startDate') ?? '');
        const endDate = String(requestUrl.searchParams.get('endDate') ?? '');
        if (!['administrador', 'encarregado'].includes(actor.role)) throw new AuthError('FORBIDDEN', 'Seu papel não pode consultar relatórios de produtividade.');
        if (!isValidDate(startDate) || !isValidDate(endDate) || startDate > endDate) throw new AuthError('INVALID_PRODUCTIVITY_PERIOD', 'Informe uma data inicial e final válidas para o relatório.');
        return json(response, 200, repository.getFieldProductivityReport({ startDate, endDate }), headers);
      }
      if (request.method === 'GET' && request.url === '/') {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...headers });
        return response.end(LOGIN_PAGE);
      }
      if (request.method === 'GET' && request.url === '/app') {
        requireUser(request);
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...headers });
        return response.end(await readFile(APP_PAGE_PATH));
      }
      const staticAsset = request.method === 'GET' && STATIC_ASSETS.get(request.url);
      if (staticAsset) {
        response.writeHead(200, { 'content-type': staticAsset.contentType, 'cache-control': 'no-store', ...headers });
        return response.end(await readFile(staticAsset.filename));
      }
      if (request.method === 'GET' && request.url === '/api/auth/me') {
        const user = requireUser(request);
        return json(response, 200, { user: { id: user.id, name: user.name, email: user.email, role: user.role } }, headers);
      }
      if (request.method === 'POST' && request.url === '/api/auth/register') {
        await auth.register(await readJson(request));
        return json(response, 201, { status: 'pending' }, headers);
      }
      if (request.method === 'POST' && request.url === '/api/auth/login') {
        const credentials = await readJson(request);
        const key = loginKey(request, credentials.email);
        let window = loginWindow();
        if (repository.isLoginThrottled({ throttleKey: key, cutoff: window.cutoff, limit: 5 })) throw new AuthError('LOGIN_THROTTLED', 'Muitas tentativas de acesso. Aguarde 15 minutos antes de tentar novamente.');
        let session;
        try {
          session = await auth.login(credentials);
        } catch (error) {
          if (error instanceof AuthError && error.code === 'INVALID_CREDENTIALS') {
            window = loginWindow();
            repository.recordLoginFailure({ throttleKey: key, cutoff: window.cutoff, now: window.now });
          }
          throw error;
        }
        repository.clearLoginFailures(key);
        const cookie = `manutencao_session=${session.token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200${secureCookies ? '; Secure' : ''}`;
        return json(response, 200, { user: session.user }, { ...headers, 'set-cookie': cookie });
      }
      if (request.method === 'POST' && request.url === '/api/auth/logout') {
        const token = sessionToken(request);
        const revokedAt = new Date().toISOString();
        const tokenHash = token ? hashToken(token) : null;
        const actor = tokenHash ? repository.findSessionUser(tokenHash, revokedAt) : null;
        if (tokenHash) repository.transaction(() => {
          const revoked = repository.revokeSession(tokenHash, revokedAt);
          if (revoked && actor) repository.insertAudit({ action: 'session.revoked', actorUserId: actor.id, createdAt: revokedAt });
        });
        const cookie = `manutencao_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureCookies ? '; Secure' : ''}`;
        return json(response, 200, { status: 'logged_out' }, { ...headers, 'set-cookie': cookie });
      }
      const workOrderStatus = requestUrl.pathname.match(/^\/api\/work-orders\/(\d+)\/status$/);
      const workOrderDetail = requestUrl.pathname.match(/^\/api\/work-orders\/(\d+)$/);
      const workOrderAssignment = requestUrl.pathname.match(/^\/api\/work-orders\/(\d+)\/assign$/);
      const workOrderAcceptance = requestUrl.pathname.match(/^\/api\/work-orders\/(\d+)\/accept$/);
      const materialSurvey = requestUrl.pathname.match(/^\/api\/work-orders\/(\d+)\/material-surveys$/);
      const workOrderCompletion = requestUrl.pathname.match(/^\/api\/work-orders\/(\d+)\/complete$/);
      const executionRelease = requestUrl.pathname.match(/^\/api\/work-orders\/(\d+)\/release-execution$/);
      const evidenceUpload = requestUrl.pathname.match(/^\/api\/work-orders\/(\d+)\/evidence$/);
      const budgetCreation = requestUrl.pathname.match(/^\/api\/work-orders\/(\d+)\/budgets$/);
      const budgetDetail = requestUrl.pathname.match(/^\/api\/work-orders\/(\d+)\/budgets\/(\d+)$/);
      const budgetReview = requestUrl.pathname.match(/^\/api\/work-orders\/(\d+)\/budgets\/(\d+)\/reviews$/);
      if (request.method === 'POST' && budgetReview) {
        const actor = requireBudgetReviewer(request);
        const body = await readJson(request);
        const decision = String(body.decision ?? '').trim();
        const comment = String(body.comment ?? '').trim();
        if (!['aprovada', 'reprovada', 'ajustes_solicitados'].includes(decision) || !comment) throw new AuthError('INVALID_BUDGET_REVIEW', 'Informe uma decisão válida e um comentário.');
        const proposal = repository.getBudgetProposal({ workOrderId: budgetReview[1], version: budgetReview[2] });
        if (!proposal) return json(response, 404, { code: 'NOT_FOUND', message: 'Orçamento não encontrado.' }, headers);
        if (proposal.authorUserId === actor.id) throw new AuthError('FORBIDDEN', 'O autor não pode revisar o próprio orçamento.');
        if (proposal.status !== 'em_analise') throw new AuthError('INVALID_BUDGET_REVIEW', 'Este orçamento já recebeu uma decisão final.');
        const reviewed = repository.transaction(() => {
          const result = repository.reviewBudgetProposal({ workOrderId: budgetReview[1], version: budgetReview[2], reviewerUserId: actor.id, decision, comment });
          if (result) repository.insertAudit({ action: 'budget.reviewed', actorUserId: actor.id, workOrderId: Number(budgetReview[1]), detailJson: JSON.stringify({ version: result.version, decision, comment }), createdAt: new Date().toISOString() });
          return result;
        });
        if (!reviewed) return json(response, 404, { code: 'NOT_FOUND', message: 'Orçamento não encontrado.' }, headers);
        return json(response, 200, { budget: reviewed }, headers);
      }
      if (request.method === 'GET' && budgetDetail) {
        requireBudgetAccess(request);
        const budget = repository.getBudgetProposal({ workOrderId: budgetDetail[1], version: budgetDetail[2] });
        if (!budget) return json(response, 404, { code: 'NOT_FOUND', message: 'Orçamento não encontrado.' }, headers);
        return json(response, 200, { budget }, headers);
      }
      if (request.method === 'GET' && budgetCreation) {
        requireBudgetAccess(request);
        const workOrder = repository.getWorkOrder(budgetCreation[1]);
        if (!workOrder) return json(response, 404, { code: 'NOT_FOUND', message: 'OS não encontrada.' }, headers);
        return json(response, 200, { budgets: repository.listBudgetProposals(workOrder.id) }, headers);
      }
      if (request.method === 'POST' && budgetCreation) {
        const actor = requireUser(request);
        if (!['administrador', 'encarregado', 'pucmpe'].includes(actor.role)) throw new AuthError('FORBIDDEN', 'Seu papel não pode enviar orçamentos.');
        const body = await readJson(request);
        const workOrder = repository.getWorkOrder(budgetCreation[1]);
        if (!workOrder || typeof body.notes !== 'string' || !body.notes.trim()) throw new AuthError('INVALID_BUDGET', 'Informe a justificativa do orçamento.');
        const proposal = repository.transaction(() => {
          const result = repository.createBudgetProposal({ workOrderId: workOrder.id, authorUserId: actor.id, totalCents: Number.isInteger(body.totalCents) ? body.totalCents : null, notes: body.notes.trim(), attachmentKeys: Array.isArray(body.attachmentKeys) ? body.attachmentKeys : [] });
          repository.insertAudit({ action: 'budget.submitted', actorUserId: actor.id, workOrderId: workOrder.id, createdAt: new Date().toISOString() });
          return result;
        });
        return json(response, 201, proposal, headers);
      }
      if (request.method === 'POST' && evidenceUpload) {
        const actor = requireUser(request);
        const contentType = String(request.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase();
        const filename = String(request.headers['x-file-name'] ?? '').trim().replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
        const allowedTypes = new Set(['image/jpeg', 'image/png', 'application/pdf']);
        const workOrderId = Number(evidenceUpload[1]);
        if (actor.role !== 'campo') throw new AuthError('FORBIDDEN', 'Somente a equipe de campo pode enviar evidências.');
        const assignedOrder = repository.listAssignedWorkOrders(actor.id).find((order) => order.id === workOrderId);
        if (!assignedOrder) throw new AuthError('FORBIDDEN', 'A evidência só pode ser enviada para uma OS atribuída a você.');
        if (['concluida', 'cancelada'].includes(String(assignedOrder.sourceStatus).toLowerCase())) throw new AuthError('WORK_ORDER_NOT_OPEN_FOR_EVIDENCE', 'Não é permitido anexar evidências após o encerramento da OS.');
        if (!allowedTypes.has(contentType) || !filename) throw new AuthError('INVALID_EVIDENCE_UPLOAD', 'Envie uma evidência JPEG, PNG ou PDF válida.');
        const declaredSize = Number(request.headers['content-length']);
        if (Number.isFinite(declaredSize) && declaredSize > 5 * 1024 * 1024) throw new AuthError('PAYLOAD_TOO_LARGE', 'Arquivo maior que o permitido.');
        const data = await readRaw(request, 5 * 1024 * 1024);
        if (!data.length || !(await hasValidEvidenceStructure(contentType, data))) throw new AuthError('INVALID_EVIDENCE_UPLOAD', 'O conteúdo do arquivo não corresponde ao tipo de evidência informado.');
        const usage = repository.getPrivateUploadUsage({ workOrderId, actorUserId: actor.id });
        if (usage.fileCount >= evidenceLimits.maxFilesPerActorWorkOrder || usage.totalBytes + data.length > evidenceLimits.maxBytesPerActorWorkOrder || usage.globalBytes + data.length > evidenceLimits.maxGlobalBytes) throw new AuthError('EVIDENCE_QUOTA_EXCEEDED', 'A cota de evidências desta OS foi atingida.');
        await mkdir(uploadDirectory, { recursive: true, mode: 0o700 });
        await chmod(uploadDirectory, 0o700);
        const filesystem = await statfs(uploadDirectory);
        if (Number(filesystem.bavail) * Number(filesystem.bsize) < evidenceLimits.minimumFreeBytes + data.length) throw new AuthError('EVIDENCE_STORAGE_UNAVAILABLE', 'O armazenamento de evidências está temporariamente indisponível.');
        const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' }[contentType];
        const storageKey = `private/evidence/${randomUUID()}.${extension}`;
        const storagePath = join(uploadDirectory, storageKey.split('/').at(-1));
        const createdAt = new Date().toISOString();
        await writeFile(storagePath, data, { flag: 'wx', mode: 0o600 });
        let evidence;
        try {
          const recorded = repository.recordPrivateUpload({ workOrderId, actorUserId: actor.id, storageKey, filename, contentType, size: data.length, createdAt, limits: evidenceLimits });
          if (!recorded.accepted) {
            const code = recorded.reason === 'quota' ? 'EVIDENCE_QUOTA_EXCEEDED' : recorded.reason === 'closed' ? 'WORK_ORDER_NOT_OPEN_FOR_EVIDENCE' : 'FORBIDDEN';
            throw new AuthError(code, recorded.reason === 'quota' ? 'A cota de evidências desta OS foi atingida.' : recorded.reason === 'closed' ? 'Não é permitido anexar evidências após o encerramento da OS.' : 'A evidência só pode ser enviada para uma OS atribuída a você.');
          }
          evidence = recorded.evidence;
        } catch (error) {
          await unlink(storagePath).catch((cleanupError) => console.error('Evidence cleanup failed', { storageKey, code: cleanupError.code }));
          throw error;
        }
        return json(response, 201, { evidence }, headers);
      }
      if (request.method === 'POST' && executionRelease) {
        const actor = requireUser(request);
        const note = String((await readJson(request)).note ?? '').trim();
        if (!['administrador', 'encarregado'].includes(actor.role) || !note) throw new AuthError('INVALID_EXECUTION_RELEASE', 'Somente administrador ou encarregado pode liberar execução com uma observação.');
        const workOrder = repository.transaction(() => {
          const result = repository.releaseWorkOrderExecution(Number(executionRelease[1]));
          if (result) repository.insertAudit({ action: 'work_order.execution_released', actorUserId: actor.id, workOrderId: result.id, detailJson: JSON.stringify({ note }), createdAt: new Date().toISOString() });
          return result;
        });
        if (!workOrder) throw new AuthError('INVALID_EXECUTION_RELEASE', 'A OS não está aguardando aquisição ou não foi encontrada.');
        return json(response, 200, { workOrder: { id: workOrder.id, sourceStatus: workOrder.sourceStatus } }, headers);
      }
      if (request.method === 'POST' && workOrderCompletion) {
        const actor = requireUser(request);
        const body = await readJson(request);
        const executionNote = String(body.executionNote ?? '').trim();
        const evidence = Array.isArray(body.evidence) ? body.evidence.map((key) => String(key).trim()).filter(Boolean) : [];
        const location = { latitude: Number(body.location?.latitude), longitude: Number(body.location?.longitude), accuracyMeters: Number(body.location?.accuracyMeters), capturedAt: String(body.location?.capturedAt ?? '').trim() };
        const validLocation = Number.isFinite(location.latitude) && location.latitude >= -90 && location.latitude <= 90 && Number.isFinite(location.longitude) && location.longitude >= -180 && location.longitude <= 180 && Number.isFinite(location.accuracyMeters) && location.accuracyMeters > 0 && location.accuracyMeters <= 100 && !Number.isNaN(Date.parse(location.capturedAt));
        if (actor.role !== 'campo' || !executionNote || !evidence.length || evidence.some((key) => !key.startsWith('private/')) || !validLocation) throw new AuthError('INVALID_COMPLETION', 'Informe a execução, evidências privadas e uma localização GPS válida (precisão de até 100 m).');
        const workOrder = repository.getWorkOrder(workOrderCompletion[1]);
        if (!workOrder) return json(response, 404, { code: 'NOT_FOUND', message: 'OS não encontrada.' }, headers);
        if (!repository.hasAcceptedWorkOrderAssignment({ workOrderId: workOrder.id, userId: actor.id })) throw new AuthError('FORBIDDEN', 'A OS precisa estar aceita por você antes da baixa.');
        if (!repository.privateUploadsBelongTo({ workOrderId: workOrder.id, actorUserId: actor.id, storageKeys: evidence })) throw new AuthError('INVALID_COMPLETION', 'As evidências devem ser uploads privados seus e vinculados a esta OS.');
        if (['aguardando_orcamento', 'aguardando_aquisicao'].includes(workOrder.sourceStatus)) throw new AuthError('WORK_ORDER_NOT_READY_FOR_COMPLETION', 'A OS aguarda orçamento ou aquisição e ainda não foi liberada para execução.');
        const completion = repository.transaction(() => {
          const result = repository.completeWorkOrder({ workOrderId: Number(workOrderCompletion[1]), actorUserId: actor.id, executionNote, evidence, location });
          if (result) repository.insertAudit({ action: 'work_order.completed', actorUserId: actor.id, workOrderId: result.workOrderId, detailJson: JSON.stringify({ evidenceCount: evidence.length, location }), createdAt: new Date().toISOString() });
          return result;
        });
        if (!completion) throw new AuthError('FORBIDDEN', 'A OS não está atribuída a você.');
        return json(response, 200, { completion }, headers);
      }
      if (request.method === 'POST' && materialSurvey) {
        const actor = requireUser(request);
        const body = await readJson(request);
        const inspectionNote = String(body.inspectionNote ?? '').trim();
        const validKinds = ['material', 'ferramenta_equipamento', 'servico_terceirizado'];
        const items = Array.isArray(body.items) ? body.items.map((item) => ({ kind: String(item.kind ?? '').trim(), description: String(item.description ?? '').trim(), quantity: Number(item.quantity), unit: String(item.unit ?? '').trim() })) : [];
        if (actor.role !== 'campo' || !inspectionNote || !items.length || items.some((item) => !validKinds.includes(item.kind) || !item.description || !Number.isFinite(item.quantity) || item.quantity <= 0 || !item.unit)) throw new AuthError('INVALID_MATERIAL_SURVEY', 'Informe a vistoria e itens válidos do levantamento.');
        const survey = repository.transaction(() => {
          const result = repository.createMaterialSurvey({ workOrderId: Number(materialSurvey[1]), actorUserId: actor.id, inspectionNote, items });
          if (result) repository.insertAudit({ action: 'material_survey.recorded', actorUserId: actor.id, workOrderId: Number(materialSurvey[1]), detailJson: JSON.stringify({ surveyId: result.id, itemCount: items.length }), createdAt: new Date().toISOString() });
          return result;
        });
        if (!survey) throw new AuthError('FORBIDDEN', 'A OS não está atribuída a você.');
        return json(response, 201, { survey }, headers);
      }
      if (request.method === 'POST' && workOrderAcceptance) {
        const actor = requireUser(request);
        if (actor.role !== 'campo') throw new AuthError('FORBIDDEN', 'Somente integrante de campo designado pode aceitar a OS.');
        const assignment = repository.transaction(() => {
          const result = repository.acceptWorkOrderAssignment({ workOrderId: workOrderAcceptance[1], userId: actor.id });
          if (result) repository.insertAudit({ action: 'work_order.accepted', actorUserId: actor.id, workOrderId: result.workOrderId, createdAt: new Date().toISOString() });
          return result;
        });
        if (!assignment) throw new AuthError('FORBIDDEN', 'A OS não está atribuída a você ou já foi aceita.');
        return json(response, 200, { assignment }, headers);
      }
      if (request.method === 'POST' && workOrderAssignment) {
        const actor = requireUser(request);
        if (!['administrador', 'encarregado'].includes(actor.role)) throw new AuthError('FORBIDDEN', 'Seu papel não pode atribuir OSs.');
        const userId = Number((await readJson(request)).userId);
        const workOrder = repository.getWorkOrder(workOrderAssignment[1]);
        const target = repository.findUserById(userId);
        if (!workOrder || !target || target.role !== 'campo' || target.status !== 'active') throw new AuthError('INVALID_ASSIGNMENT', 'Selecione um integrante ativo da equipe de campo.');
        repository.transaction(() => {
          repository.assignWorkOrder({ workOrderId: workOrder.id, userId });
          repository.insertAudit({ action: 'work_order.assigned', actorUserId: actor.id, targetUserId: userId, workOrderId: workOrder.id, createdAt: new Date().toISOString() });
        });
        return json(response, 200, { status: 'assigned' }, headers);
      }
      if (request.method === 'GET' && requestUrl.pathname === '/api/field/work-orders') {
        const actor = requireUser(request);
        if (actor.role !== 'campo') throw new AuthError('FORBIDDEN', 'Esta fila é exclusiva da equipe de campo.');
        return json(response, 200, { workOrders: repository.listAssignedWorkOrders(actor.id) }, headers);
      }
      if (request.method === 'POST' && workOrderStatus) {
        const actor = requireUser(request);
        if (!['administrador', 'encarregado', 'pucmpe'].includes(actor.role)) throw new AuthError('FORBIDDEN', 'Seu papel não pode alterar o estado operacional da OS.');
        const body = await readJson(request);
        const sourceStatus = String(body.sourceStatus ?? '').trim();
        const statuses = new Set(['OS Aberta', 'Em Atendimento', 'Material Solicitado', 'Material Disponível', 'Pendente de Material', 'Pendente Outros', 'Pendente Solicitante', 'pendente', 'em_atendimento']);
        if (!statuses.has(sourceStatus)) throw new AuthError('INVALID_WORK_ORDER', 'Status operacional inválido ou protegido.');
        const current = repository.getWorkOrder(workOrderStatus[1]);
        if (!current) return json(response, 404, { code: 'NOT_FOUND', message: 'OS não encontrada.' }, headers);
        if (['concluida', 'cancelada'].includes(normalizeStatus(current.sourceStatus))) throw new AuthError('INVALID_WORK_ORDER', 'Uma OS terminal não pode ser reaberta por este comando.');
        const workOrder = repository.updateWorkOrderWithAudit(workOrderStatus[1], { sourceStatus, lastUpdatedBy: actor.name }, { action: 'work_order.status_changed', actorUserId: actor.id, createdAt: new Date().toISOString() });
        if (!workOrder) return json(response, 404, { code: 'NOT_FOUND', message: 'OS não encontrada.' }, headers);
        return json(response, 200, { workOrder }, headers);
      }
      if (request.method === 'PATCH' && workOrderDetail) {
        const actor = requireUser(request);
        if (!['administrador', 'encarregado', 'pucmpe'].includes(actor.role)) throw new AuthError('FORBIDDEN', 'Seu papel não pode editar OSs.');
        const body = await readJson(request);
        const allowed = new Set(['description', 'location', 'category', 'requester', 'serviceStartedAt', 'team', 'concludedAt']);
        if (Object.keys(body).some((key) => !allowed.has(key))) throw new AuthError('INVALID_WORK_ORDER', 'A atualização contém campos não permitidos.');
        const text = (name, { required = false, max = 2_000 } = {}) => {
          if (!Object.hasOwn(body, name)) return undefined;
          const value = String(body[name] ?? '').trim();
          if (required && !value) throw new AuthError('INVALID_WORK_ORDER', 'Descrição é obrigatória.');
          if (value.length > max) throw new AuthError('INVALID_WORK_ORDER', `O campo ${name} excede o limite permitido.`);
          return value || null;
        };
        const date = (name) => {
          if (!Object.hasOwn(body, name)) return undefined;
          const value = String(body[name] ?? '').trim();
          if (value && !isValidDate(value)) throw new AuthError('INVALID_WORK_ORDER', `O campo ${name} deve usar uma data real no formato AAAA-MM-DD.`);
          return value || null;
        };
        const fields = {
          description: text('description', { required: true, max: 5_000 }),
          location: text('location', { max: 300 }),
          category: text('category', { max: 200 }), requester: text('requester', { max: 300 }),
          serviceStartedAt: date('serviceStartedAt'), team: text('team', { max: 1_000 }), concludedAt: date('concludedAt'),
          lastUpdatedBy: actor.name,
        };

        if (fields.description === undefined) delete fields.description;
        const workOrder = repository.updateWorkOrderWithAudit(workOrderDetail[1], fields, { actorUserId: actor.id, createdAt: new Date().toISOString() });
        if (!workOrder) return json(response, 404, { code: 'NOT_FOUND', message: 'OS não encontrada.' }, headers);
        return json(response, 200, { workOrder }, headers);
      }
      if (request.method === 'GET' && workOrderDetail) {
        const actor = requireUser(request);
        if (actor.role === 'campo') throw new AuthError('FORBIDDEN', 'Use a fila de campo para consultar suas OSs.');
        const workOrder = repository.getWorkOrder(workOrderDetail[1]);
        if (!workOrder) return json(response, 404, { code: 'NOT_FOUND', message: 'OS não encontrada.' }, headers);
        return json(response, 200, { workOrder: workOrderForRole(workOrder, actor.role) }, headers);
      }
      if (request.method === 'POST' && requestUrl.pathname === '/api/work-orders') {
        const actor = requireUser(request);
        if (!['administrador', 'encarregado', 'pucmpe'].includes(actor.role)) throw new AuthError('FORBIDDEN', 'Seu papel não pode abrir OSs.');
        const body = await readJson(request);
        const description = String(body.description ?? '').trim();
        if (!description) throw new AuthError('INVALID_WORK_ORDER', 'Descrição é obrigatória.');
        const workOrder = repository.transaction(() => {
          const result = repository.createWorkOrder({ description, sourceStatus: String(body.sourceStatus ?? 'pendente').trim() || 'pendente', sourceNumber: String(body.sourceNumber ?? '').trim() || null });
          repository.insertAudit({ action: 'work_order.created', actorUserId: actor.id, workOrderId: result.id, detailJson: JSON.stringify({ sourceNumber: result.sourceNumber }), createdAt: new Date().toISOString() });
          return result;
        });
        return json(response, 201, { workOrder }, headers);
      }
      if (request.method === 'GET' && requestUrl.pathname === '/api/work-orders') {
        const actor = requireUser(request);
        if (actor.role === 'campo') throw new AuthError('FORBIDDEN', 'Use a fila de campo para consultar suas OSs.');
        const workOrders = repository.listWorkOrders({ query: requestUrl.searchParams.get('q') ?? '' }).map((order) => workOrderForRole(order, actor.role));
        return json(response, 200, { workOrders }, headers);
      }
      if (request.method === 'GET' && request.url === '/api/field-users') {
        const actor = requireUser(request);
        if (!['administrador', 'encarregado'].includes(actor.role)) throw new AuthError('FORBIDDEN', 'Seu papel não pode consultar a equipe de campo.');
        const users = repository.listUsers()
          .filter((user) => user.role === 'campo' && user.status === 'active')
          .map(({ id, name }) => ({ id, name }));
        return json(response, 200, { users }, headers);
      }
      if (request.method === 'GET' && request.url === '/api/admin/users') {
        requireAdmin(request);
        return json(response, 200, { users: repository.listUsers().map(({ id, name, email, role, status, createdAt }) => ({ id, name, email, role, status, createdAt })) }, headers);
      }
      const approval = request.url?.match(/^\/api\/admin\/users\/(\d+)\/approve$/);
      if (request.method === 'POST' && approval) {
        const actor = requireAdmin(request);
        const user = await auth.approveUser({ actor, userId: approval[1], role: (await readJson(request)).role });
        return json(response, 200, { user }, headers);
      }
      return json(response, 404, { code: 'NOT_FOUND', message: 'Rota não encontrada.' }, headers);
    } catch (error) {
      if (error instanceof AuthError) {
        const status = ['LOGIN_THROTTLED', 'EVIDENCE_QUOTA_EXCEEDED'].includes(error.code) ? 429 : error.code === 'ACCOUNT_PENDING' || error.code === 'FORBIDDEN' ? 403 : error.code === 'INVALID_CREDENTIALS' ? 401 : error.code === 'EMAIL_ALREADY_REGISTERED' ? 409 : 400;
        return json(response, status, { code: error.code, message: error.message }, headers);
      }
      console.error('Unhandled request error', error);
      return json(response, 500, { code: 'INTERNAL_ERROR', message: 'Não foi possível concluir a solicitação.' }, headers);
    }
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;
  return server;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const repository = createRepository({ filename: process.env.DATABASE_PATH ?? './runtime/app.sqlite' });
  repository.initialize();
  const server = createHttpServer({ repository, secureCookies: process.env.NODE_ENV === 'production', uploadDirectory: process.env.EVIDENCE_UPLOAD_DIRECTORY || undefined });
  const port = Number(process.env.PORT ?? 3000);
  server.listen(port, '0.0.0.0', () => console.log(`Manutenção em execução na porta ${port}`));
}
