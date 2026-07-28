let selectedOrderId = null;
let currentUser = null;

async function request(url, options = {}) {
  const response = await fetch(url, options);
  const body = await response.json();
  if (!response.ok) throw new Error(body.message || 'Não foi possível concluir a solicitação.');
  return body;
}

function showNotice(message) {
  document.querySelector('#notice').textContent = message;
}

function canManageOrders() {
  return ['administrador', 'encarregado', 'pucmpe'].includes(currentUser.role);
}

function canViewProductivity() {
  return ['administrador', 'encarregado'].includes(currentUser.role);
}

function offlineDb() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('manutencao-offline', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('completions', { keyPath: 'id', autoIncrement: true });
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

async function offlineEntries() {
  const db = await offlineDb();
  return new Promise((resolve, reject) => { const request = db.transaction('completions').objectStore('completions').getAll(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
}

async function addOfflineCompletion(record) {
  const db = await offlineDb();
  await new Promise((resolve, reject) => { const request = db.transaction('completions', 'readwrite').objectStore('completions').add(record); request.onsuccess = resolve; request.onerror = () => reject(request.error); });
  await refreshPendingSync();
}

async function deleteOfflineCompletion(id) {
  const db = await offlineDb();
  await new Promise((resolve, reject) => { const request = db.transaction('completions', 'readwrite').objectStore('completions').delete(id); request.onsuccess = resolve; request.onerror = () => reject(request.error); });
}

async function refreshPendingSync() {
  const count = (await offlineEntries()).length;
  document.querySelector('#pending-sync').textContent = `Sincronizações pendentes: ${count}.`;
}

async function sendCompletion(record) {
  const evidence = [];
  for (const file of record.files) {
    const { evidence: uploaded } = await request(`/api/work-orders/${record.workOrderId}/evidence`, { method: 'POST', headers: { 'content-type': file.type, 'x-file-name': file.name }, body: file });
    evidence.push(uploaded.storageKey);
  }
  return request(`/api/work-orders/${record.workOrderId}/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ executionNote: record.executionNote, evidence, location: record.location }) });
}

async function syncPendingCompletions() {
  if (!navigator.onLine || !currentUser || currentUser.role !== 'campo') return refreshPendingSync();
  for (const record of await offlineEntries()) {
    if (record.userId !== currentUser.id) continue;
    try { await sendCompletion(record); await deleteOfflineCompletion(record.id); }
    catch (error) { if (error instanceof TypeError) break; showNotice(`A baixa pendente da OS ${record.workOrderId} precisa de revisão: ${error.message}`); break; }
  }
  await refreshPendingSync();
}

async function loadFieldQueue() {
  document.querySelector('#field-panel').hidden = false;
  document.querySelector('#orders-panel').hidden = true;
  const container = document.querySelector('#field-orders');
  container.replaceChildren();
  const { workOrders } = await request('/api/field/work-orders');
  for (const order of workOrders) {
    const card = document.createElement('article');
    card.textContent = `OS ${order.sourceNumber || order.id} · ${order.description} · ${order.assignmentStatus}`;
    if (order.assignmentStatus === 'atribuida') {
      const accept = document.createElement('button');
      accept.textContent = 'Aceitar OS';
      accept.onclick = async () => { try { await request(`/api/work-orders/${order.id}/accept`, { method: 'POST' }); await loadFieldQueue(); } catch (error) { showNotice(error.message); } };
      card.append(' ', accept);
    } else if (order.assignmentStatus === 'aceita') {
      const survey = document.createElement('button'); survey.textContent = 'Registrar levantamento'; survey.onclick = () => { document.querySelector('#survey-form').dataset.workOrderId = order.id; document.querySelector('#survey-dialog').showModal(); };
      const complete = document.createElement('button'); complete.textContent = 'Concluir OS'; complete.onclick = () => { const form = document.querySelector('#completion-form'); form.dataset.workOrderId = order.id; document.querySelector('#location-status').textContent = 'A localização GPS será capturada ao concluir o serviço.'; document.querySelector('#location-pin').hidden = true; document.querySelector('#completion-dialog').showModal(); };
      card.append(' ', survey, ' ', complete);
    }
    container.append(card);
  }
  if (!workOrders.length) container.textContent = 'Nenhuma OS atribuída a você.';
}

function renderOrders(workOrders) {
  const body = document.querySelector('#orders');
  body.replaceChildren();
  for (const order of workOrders) {
    const row = document.createElement('tr');
    for (const value of [order.sourceNumber || '—', order.facilityName || '—', order.description, order.sourceStatus || '—']) {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.append(cell);
    }
    const action = document.createElement('td');
    const button = document.createElement('button');
    button.textContent = 'Ver detalhes';
    button.onclick = async () => {
      const { workOrder } = await request(`/api/work-orders/${order.id}`);
      showNotice(`OS ${workOrder.sourceNumber || 'sem número'}: ${workOrder.description}`);
      await loadBudgets(workOrder);
      if (!canManageOrders()) return;
      selectedOrderId = workOrder.id;
      const form = document.querySelector('#edit-order-form');
      form.description.value = workOrder.description;
      document.querySelector('#order-dialog').showModal();
      if (currentUser.role === 'administrador') {
        const assign = document.createElement('button');
        assign.type = 'button'; assign.textContent = 'Atribuir campo';
        assign.onclick = () => openAssignment(workOrder);
        form.append(' ', assign);
      }
    };
    action.append(button);
    row.append(action);
    body.append(row);
  }
}

async function openAssignment(workOrder) {
  const { users } = await request('/api/admin/users');
  const select = document.querySelector('#assignment-form select[name="userId"]');
  select.replaceChildren();
  for (const user of users.filter((user) => user.role === 'campo' && user.status === 'active')) {
    const option = document.createElement('option'); option.value = user.id; option.textContent = `${user.name} · ${user.email}`; select.append(option);
  }
  if (!select.options.length) throw new Error('Não há colaboradores de campo ativos para atribuir.');
  const form = document.querySelector('#assignment-form');
  form.dataset.workOrderId = workOrder.id;
  document.querySelector('#assignment-order-label').textContent = `OS ${workOrder.sourceNumber || workOrder.id}: ${workOrder.description}`;
  document.querySelector('#order-dialog').close();
  document.querySelector('#assignment-dialog').showModal();
}

async function loadAdminUsers() {
  if (currentUser.role !== 'administrador') return;
  document.querySelector('#admin').hidden = false;
  const { users } = await request('/api/admin/users');
  const body = document.querySelector('#users');
  body.replaceChildren();
  for (const user of users) {
    const row = document.createElement('tr');
    for (const value of [user.name, user.email, user.status, user.role]) {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.append(cell);
    }
    const action = document.createElement('td');
    if (user.status === 'pending') {
      const select = document.createElement('select');
      for (const role of ['encarregado', 'pucmpe', 'campo', 'visualizador']) {
        const option = document.createElement('option'); option.value = role; option.textContent = role; select.append(option);
      }
      const approve = document.createElement('button');
      approve.textContent = 'Aprovar';
      approve.onclick = async () => { await request(`/api/admin/users/${user.id}/approve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: select.value }) }); await loadAdminUsers(); };
      action.append(select, approve);
    }
    row.append(action);
    body.append(row);
  }
}

async function loadBudgets(workOrder) {
  const panel = document.querySelector('#budget-panel');
  panel.hidden = false;
  panel.dataset.workOrderId = workOrder.id;
  document.querySelector('#budget-order-label').textContent = `OS ${workOrder.sourceNumber || workOrder.id}: ${workOrder.description}`;
  document.querySelector('#new-budget').hidden = !canManageOrders();
  const list = document.querySelector('#budget-list');
  list.replaceChildren();
  try {
    const { budgets } = await request(`/api/work-orders/${workOrder.id}/budgets`);
    for (const budget of budgets) {
      const row = document.createElement('article');
      row.textContent = `Versão ${budget.version} · ${budget.status} · ${budget.totalCents == null ? 'valor não informado' : `${budget.totalCents} centavos`}`;
      const detail = document.createElement('button'); detail.textContent = 'Ver orçamento';
      detail.onclick = async () => openBudget(workOrder.id, budget.version);
      row.append(' ', detail);
      list.append(row);
    }
    if (!budgets.length) list.textContent = 'Nenhum orçamento enviado para esta OS.';
  } catch (error) { showNotice(error.message); panel.hidden = true; }
}

async function openBudget(workOrderId, version) {
  const { budget } = await request(`/api/work-orders/${workOrderId}/budgets/${version}`);
  const history = budget.reviews.map((review) => `${review.decision}: ${review.comment}`).join(' | ') || 'Sem revisões.';
  document.querySelector('#budget-detail').textContent = `Versão ${budget.version}: ${budget.notes}. Anexos: ${budget.attachmentKeys.join(', ') || 'nenhum'}. Histórico: ${history}`;
  const form = document.querySelector('#review-budget-form');
  form.dataset.workOrderId = workOrderId;
  form.dataset.version = version;
  const mayReview = ['administrador', 'pucmpe'].includes(currentUser.role);
  for (const element of form.querySelectorAll('select, textarea, button[type="submit"]')) element.disabled = !mayReview;
  document.querySelector('#budget-dialog').showModal();
}

async function loadProductivity() {
  if (!canViewProductivity()) return;
  const panel = document.querySelector('#productivity-panel');
  panel.hidden = false;
  const form = document.querySelector('#productivity-form');
  const { startDate, endDate } = Object.fromEntries(new FormData(form));
  const report = await request(`/api/reports/field-productivity?startDate=${encodeURIComponent(startDate)}&endDate=${encodeURIComponent(endDate)}`);
  document.querySelector('#productivity-team').textContent = `Equipe de campo: ${report.team.completedActivities} créditos de atividade em ${report.team.completedWorkOrders} OSs concluídas.`;
  const people = document.querySelector('#productivity-people');
  people.replaceChildren();
  for (const person of report.people) { const row = document.createElement('tr'); for (const value of [person.name, person.completedActivities]) { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); } people.append(row); }
  if (!report.people.length) people.innerHTML = '<tr><td colspan="2">Nenhuma atividade concluída no período.</td></tr>';
  const chart = document.querySelector('#productivity-chart');
  chart.replaceChildren();
  const maximum = Math.max(1, ...report.weeks.map((week) => week.completedActivities));
  for (const week of report.weeks) { const row = document.createElement('div'); const label = document.createElement('span'); label.textContent = `Semana de ${week.weekStart}: ${week.completedActivities} atividades / ${week.completedWorkOrders} OSs`; const bar = document.createElement('div'); bar.style.cssText = `height: 1.5rem; width: ${Math.round((week.completedActivities / maximum) * 100)}%; min-width: ${week.completedActivities ? '0.5rem' : '0'}; background: #1769aa;`; bar.title = label.textContent; row.append(label, bar); chart.append(row); }
}

function initializeProductivityPeriod() {
  const form = document.querySelector('#productivity-form');
  const today = new Date();
  const format = (value) => value.toISOString().slice(0, 10);
  form.startDate.value = format(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)));
  form.endDate.value = format(today);
}

async function load() {
  try {
    currentUser = (await request('/api/auth/me')).user;
    showNotice(`Sessão ativa: ${currentUser.name} (${currentUser.role}).`);
    if (currentUser.role === 'campo') { await syncPendingCompletions(); return loadFieldQueue(); }
    if (!canManageOrders()) document.querySelector('#new-order').hidden = true;
    renderOrders((await request('/api/work-orders')).workOrders);
    await loadAdminUsers();
    await loadProductivity();
  } catch { location.assign('/'); }
}

function captureGpsLocation() {
  if (!navigator.geolocation) return Promise.reject(new Error('Este dispositivo não disponibiliza localização GPS.'));
  document.querySelector('#location-status').textContent = 'Obtendo localização GPS do dispositivo…';
  return new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition((position) => {
    const location = { latitude: position.coords.latitude, longitude: position.coords.longitude, accuracyMeters: position.coords.accuracy, capturedAt: new Date(position.timestamp).toISOString() };
    const pin = document.querySelector('#location-pin');
    pin.href = `https://www.openstreetmap.org/?mlat=${location.latitude}&mlon=${location.longitude}#map=18/${location.latitude}/${location.longitude}`;
    pin.hidden = false;
    document.querySelector('#location-status').textContent = `GPS capturado com precisão de ${Math.round(location.accuracyMeters)} m.`;
    resolve(location);
  }, () => reject(new Error('Não foi possível obter o GPS. Verifique a permissão de localização e tente novamente.')), { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 }));
}

document.querySelector('#order-search').oninput = (event) => {
  const term = event.currentTarget.value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  for (const row of document.querySelectorAll('#orders tr')) row.hidden = Boolean(term) && !row.textContent.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().includes(term);
};
document.querySelector('#new-order-form').onsubmit = async (event) => { event.preventDefault(); try { await request('/api/work-orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))) }); await load(); event.currentTarget.reset(); } catch (error) { showNotice(error.message); } };
document.querySelector('#close-order-dialog').onclick = () => document.querySelector('#order-dialog').close();
document.querySelector('#close-assignment-dialog').onclick = () => document.querySelector('#assignment-dialog').close();
document.querySelector('#assignment-form').onsubmit = async (event) => { event.preventDefault(); try { const form = event.currentTarget; await request(`/api/work-orders/${form.dataset.workOrderId}/assign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: Number(form.userId.value) }) }); document.querySelector('#assignment-dialog').close(); showNotice('Colaborador de campo atribuído à OS.'); } catch (error) { showNotice(error.message); } };
document.querySelector('#edit-order-form').onsubmit = async (event) => { event.preventDefault(); try { const payload = Object.fromEntries(new FormData(event.currentTarget)); delete payload.sourceStatus; await request(`/api/work-orders/${selectedOrderId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }); document.querySelector('#order-dialog').close(); await load(); } catch (error) { showNotice(error.message); } };
document.querySelector('#new-budget-form').onsubmit = async (event) => { event.preventDefault(); try { const form = new FormData(event.currentTarget); const totalCents = form.get('totalCents'); const payload = { notes: form.get('notes'), attachmentKeys: String(form.get('attachmentKeys')).split('\n').map((key) => key.trim()).filter(Boolean) }; if (totalCents) payload.totalCents = Number(totalCents); const id = document.querySelector('#budget-panel').dataset.workOrderId; await request(`/api/work-orders/${id}/budgets`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }); event.currentTarget.reset(); await loadBudgets({ id, sourceNumber: '', description: '' }); } catch (error) { showNotice(error.message); } };
document.querySelector('#close-budget-dialog').onclick = () => document.querySelector('#budget-dialog').close();
document.querySelector('#review-budget-form').onsubmit = async (event) => { event.preventDefault(); try { const form = event.currentTarget; await request(`/api/work-orders/${form.dataset.workOrderId}/budgets/${form.dataset.version}/reviews`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(form))) }); document.querySelector('#budget-dialog').close(); await loadBudgets({ id: form.dataset.workOrderId, sourceNumber: '', description: '' }); } catch (error) { showNotice(error.message); } };
for (const button of document.querySelectorAll('[data-close]')) button.onclick = () => document.querySelector(`#${button.dataset.close}`).close();
document.querySelector('#survey-form').onsubmit = async (event) => { event.preventDefault(); try { const form = event.currentTarget; const data = new FormData(form); await request(`/api/work-orders/${form.dataset.workOrderId}/material-surveys`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ inspectionNote: data.get('inspectionNote'), items: [{ kind: data.get('kind'), description: data.get('description'), quantity: Number(data.get('quantity')), unit: data.get('unit') }] }) }); form.reset(); document.querySelector('#survey-dialog').close(); await loadFieldQueue(); } catch (error) { showNotice(error.message); } };
document.querySelector('#productivity-form').onsubmit = async (event) => { event.preventDefault(); try { await loadProductivity(); } catch (error) { showNotice(error.message); } };

document.querySelector('#completion-form').onsubmit = async (event) => { event.preventDefault(); try { const form = event.currentTarget; const data = new FormData(form); const location = await captureGpsLocation(); if (location.accuracyMeters > 100) throw new Error('A precisão do GPS está acima de 100 m. Vá para uma área com melhor sinal e tente novamente.'); const record = { userId: currentUser.id, workOrderId: Number(form.dataset.workOrderId), executionNote: data.get('executionNote'), files: data.getAll('files'), location, queuedAt: new Date().toISOString() }; if (!navigator.onLine) { await addOfflineCompletion(record); form.reset(); document.querySelector('#completion-dialog').close(); showNotice('Baixa, fotos e GPS guardados neste dispositivo para sincronização posterior.'); return; } try { await sendCompletion(record); form.reset(); document.querySelector('#completion-dialog').close(); await loadFieldQueue(); } catch (error) { if (!(error instanceof TypeError)) throw error; await addOfflineCompletion(record); form.reset(); document.querySelector('#completion-dialog').close(); showNotice('Falha de conexão: baixa, fotos e GPS guardados neste dispositivo para sincronização posterior.'); } } catch (error) { showNotice(error.message); } };

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/service-worker.js').catch(() => {});
window.addEventListener('online', () => syncPendingCompletions().catch(() => {}));

initializeProductivityPeriod();
load();
