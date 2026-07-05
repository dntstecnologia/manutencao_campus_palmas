/**
 * ══════════════════════════════════════════════════════════════════════════
 *  FORÇA-TAREFA DE MANUTENÇÃO · CÂMPUS DE PALMAS — BACKEND (Google Apps Script)
 * ══════════════════════════════════════════════════════════════════════════
 *
 *  Este arquivo é o backend do dashboard (index.html). Ele roda como
 *  "App da Web" do Google Apps Script, vinculado à planilha das OSs.
 *
 *  COMO IMPLANTAR: veja o README.md do repositório.
 *
 *  Segurança:
 *   - Toda leitura e escrita de dados exige um ID Token do Google Sign-In,
 *     validado no servidor (endpoint tokeninfo) e autorizado contra a aba
 *     "Usuarios" da planilha.
 *   - O GET público não retorna mais dados — serve apenas como teste de
 *     conectividade.
 *   - Toda alteração gera linhas na aba "Auditoria" (campo a campo, com
 *     valor antigo e novo, lidos DESTA planilha no momento da gravação).
 *
 *  Papéis (coluna "papel" da aba Usuarios):
 *   - encarregado : administra tudo (edita OS, atribui, gerencia usuários)
 *   - campo       : equipe de campo — vê apenas as OSs atribuídas a ele,
 *                   pode iniciar atendimento e dar baixa (foto + assinatura)
 *   - visualizador: somente leitura do dashboard
 */

// ── CONFIGURAÇÃO ────────────────────────────────────────────────────────────
// Client ID do Google Sign-In (o mesmo usado no index.html).
var CLIENT_ID = '640302415086-egipnblfa5r8qglhnq75qg7iucol2pq0.apps.googleusercontent.com';

// Nomes das abas da planilha.
var SHEET_OS    = 'OSs';        // ajuste se a aba de OSs tiver outro nome
var SHEET_USERS = 'Usuarios';
var SHEET_AUDIT = 'Auditoria';
var SHEET_BAIXAS = 'Baixas';

// Pasta raiz no Drive para fotos e assinaturas (criada pelo setup()).
var DRIVE_ROOT_NAME = 'UFT-Manutencao-Evidencias';

// Campos de OS que podem ser alterados via action "update", por papel.
var CAMPOS_EDITAVEIS = {
  encarregado: ['statusAtual', 'inicio', 'equipe', 'conclusao'],
  campo:       ['statusAtual', 'inicio'],
};

var PAPEIS_VALIDOS = ['encarregado', 'campo', 'visualizador'];

// ── SETUP (executar 1x manualmente no editor do Apps Script) ────────────────
/**
 * Cria as abas Usuarios/Auditoria/Baixas (se não existirem), garante as
 * colunas novas na aba de OSs, cria a pasta de evidências no Drive e
 * cadastra o dono da planilha como primeiro encarregado.
 */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  ensureSheet_(SHEET_USERS, ['email', 'nome', 'papel', 'ativo', 'criadoEm', 'criadoPor']);
  ensureSheet_(SHEET_AUDIT, ['timestamp', 'email', 'nome', 'acao', 'numOS', 'campo', 'valorAntigo', 'valorNovo']);
  ensureSheet_(SHEET_BAIXAS, ['numOS', 'dataHora', 'executorEmail', 'executorNome', 'descricaoServico', 'fotosIds', 'assinaturaId', 'nomeAssinante', 'urlPasta']);

  // Colunas novas na aba de OSs (atribuição de equipe de campo).
  var os = osSheet_();
  var headers = os.getRange(1, 1, 1, Math.max(1, os.getLastColumn())).getValues()[0].map(String);
  ['responsavelCampo', 'dataProgramada', 'atribuidoPor', 'atribuidoEm', 'historicoLog'].forEach(function (h) {
    if (headers.indexOf(h) === -1) {
      os.getRange(1, os.getLastColumn() + 1).setValue(h);
      headers.push(h);
    }
  });

  // Pasta raiz de evidências no Drive.
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('DRIVE_FOLDER_ID')) {
    var it = DriveApp.getFoldersByName(DRIVE_ROOT_NAME);
    var folder = it.hasNext() ? it.next() : DriveApp.createFolder(DRIVE_ROOT_NAME);
    props.setProperty('DRIVE_FOLDER_ID', folder.getId());
  }

  // Dono da planilha como primeiro encarregado.
  var ownerEmail = Session.getEffectiveUser().getEmail();
  if (ownerEmail && !findUser_(ownerEmail)) {
    ss.getSheetByName(SHEET_USERS).appendRow([ownerEmail, 'Administrador', 'encarregado', true, new Date(), 'setup()']);
  }

  Logger.log('Setup concluído. Pasta Drive: ' + props.getProperty('DRIVE_FOLDER_ID'));
}

// ── ENTRADAS HTTP ───────────────────────────────────────────────────────────
/**
 * GET: apenas teste de conectividade (JSONP se houver callback).
 * NÃO retorna dados — a leitura agora é autenticada via POST action:"list".
 */
function doGet(e) {
  var body = JSON.stringify({ ok: true, version: '2.0', requiresAuth: true });
  var cb = e && e.parameter && e.parameter.callback;
  if (cb) {
    return ContentService.createTextOutput(cb + '(' + body + ')')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(body).setMimeType(ContentService.MimeType.JSON);
}

/**
 * POST: todas as ações. Corpo form-encoded com campo "data" = JSON:
 *   { action, token, ...parametros }
 * Resposta sempre HTTP 200 com envelope:
 *   { success:true, ... }  ou  { success:false, code:400|401|403|404, error }
 */
function doPost(e) {
  var req;
  try {
    req = JSON.parse((e && e.parameter && e.parameter.data) || '{}');
  } catch (err) {
    return json_({ success: false, code: 400, error: 'JSON inválido.' });
  }

  try {
    var action = String(req.action || 'update'); // sem action = contrato legado (update)

    // 1) Autenticação (toda ação exige token).
    var tokenInfo = verifyToken_(req.token);
    if (!tokenInfo) {
      return json_({ success: false, code: 401, error: 'Sessão inválida ou expirada. Entre novamente.' });
    }

    // 2) Autorização (usuário cadastrado e ativo).
    var user = findUser_(tokenInfo.email);
    if (!user || !user.ativo) {
      return json_({
        success: false, code: 403,
        error: 'E-mail ' + tokenInfo.email + ' não autorizado. Solicite cadastro ao encarregado.'
      });
    }

    switch (action) {
      case 'me':         return json_({ success: true, user: publicUser_(user) });
      case 'list':       return actionList_(user);
      case 'update':     return actionUpdate_(user, req);
      case 'assign':     return actionAssign_(user, req);
      case 'uploadFoto': return actionUploadFoto_(user, req);
      case 'baixa':      return actionBaixa_(user, req);
      case 'audit':      return actionAudit_(user, req);
      case 'listUsers':  return actionListUsers_(user);
      case 'addUser':    return actionAddUser_(user, req);
      case 'updateUser': return actionUpdateUser_(user, req);
      default:
        return json_({ success: false, code: 400, error: 'Ação desconhecida: ' + action });
    }
  } catch (err) {
    if (err && err.code) return json_({ success: false, code: err.code, error: err.message });
    return json_({ success: false, code: 500, error: 'Erro interno: ' + (err && err.message ? err.message : err) });
  }
}

// ── AUTENTICAÇÃO ────────────────────────────────────────────────────────────
/**
 * Valida o ID Token do Google Sign-In via endpoint tokeninfo.
 * Cacheia o resultado por ~5 min (CacheService) para poupar cota de UrlFetch.
 * Retorna { email, name } ou null.
 */
function verifyToken_(token) {
  if (!token) return null;
  var cache = CacheService.getScriptCache();
  var key = 'tok_' + Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token)).slice(0, 40);
  var cached = cache.get(key);
  if (cached) return JSON.parse(cached);

  var resp = UrlFetchApp.fetch(
    'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token),
    { muteHttpExceptions: true });
  if (resp.getResponseCode() !== 200) return null;

  var info = JSON.parse(resp.getContentText());
  if (info.aud !== CLIENT_ID) return null;
  if (Number(info.exp) * 1000 < Date.now()) return null;
  if (info.email_verified !== 'true' && info.email_verified !== true) return null;

  var out = { email: String(info.email).toLowerCase(), name: info.name || info.email };
  // Cache até 5 min, mas nunca além da expiração do próprio token.
  var ttl = Math.max(30, Math.min(300, Math.floor(Number(info.exp) - Date.now() / 1000)));
  cache.put(key, JSON.stringify(out), ttl);
  return out;
}

function findUser_(email) {
  if (!email) return null;
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_USERS);
  if (!sh || sh.getLastRow() < 2) return null;
  var rows = sh.getRange(2, 1, sh.getLastRow() - 1, 4).getValues();
  var target = String(email).trim().toLowerCase();
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0]).trim().toLowerCase() === target) {
      return {
        row: i + 2,
        email: target,
        nome: String(rows[i][1] || ''),
        papel: String(rows[i][2] || '').trim().toLowerCase(),
        ativo: rows[i][3] === true || String(rows[i][3]).toUpperCase() === 'TRUE' || rows[i][3] === 1,
      };
    }
  }
  return null;
}

function publicUser_(u) {
  return { email: u.email, nome: u.nome, papel: u.papel };
}

function requireRole_(user, roles) {
  if (roles.indexOf(user.papel) === -1) {
    throw { code: 403, message: 'Seu papel (' + user.papel + ') não permite esta ação.' };
  }
}

// ── AÇÕES ───────────────────────────────────────────────────────────────────
function actionList_(user) {
  var all = readAllOs_();
  var data = all.list;
  if (user.papel === 'campo') {
    // Equipe de campo recebe apenas as suas OSs (menos payload no celular).
    data = data.filter(function (d) {
      return String(d.responsavelCampo || '').trim().toLowerCase() === user.email;
    });
  }
  return json_({ success: true, user: publicUser_(user), data: data, count: data.length });
}

function actionUpdate_(user, req) {
  requireRole_(user, ['encarregado', 'campo']);
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var os = findOsRow_(req.numOS);
    if (!os) return json_({ success: false, code: 404, error: 'OS ' + req.numOS + ' não encontrada.' });

    if (user.papel === 'campo') {
      var resp = String(os.data.responsavelCampo || '').trim().toLowerCase();
      if (resp !== user.email) {
        return json_({ success: false, code: 403, error: 'Esta OS não está atribuída a você.' });
      }
    }

    var permitidos = CAMPOS_EDITAVEIS[user.papel];
    var mudancas = applyFields_(os, req, permitidos, user, 'update');
    if (mudancas.length) appendLegacyLog_(os, user, 'Status: ' + (os.data.statusAtual || '—'));
    return json_({ success: true, changed: mudancas });
  } finally {
    lock.releaseLock();
  }
}

function actionAssign_(user, req) {
  requireRole_(user, ['encarregado']);
  var alvo = findUser_(req.responsavelCampo);
  if (!alvo || !alvo.ativo || alvo.papel !== 'campo') {
    return json_({ success: false, code: 400, error: 'Destinatário precisa ser um usuário ativo com papel "campo".' });
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var os = findOsRow_(req.numOS);
    if (!os) return json_({ success: false, code: 404, error: 'OS ' + req.numOS + ' não encontrada.' });

    var mudancas = applyFields_(
      os,
      { responsavelCampo: alvo.email, dataProgramada: String(req.dataProgramada || '') },
      ['responsavelCampo', 'dataProgramada'],
      user, 'assign');
    setCell_(os, 'atribuidoPor', user.email);
    setCell_(os, 'atribuidoEm', new Date());
    appendLegacyLog_(os, user, 'Atribuída a ' + alvo.nome + ' para ' + (req.dataProgramada || 'sem data'));
    return json_({ success: true, changed: mudancas });
  } finally {
    lock.releaseLock();
  }
}

function actionUploadFoto_(user, req) {
  requireRole_(user, ['encarregado', 'campo']);
  var os = findOsRow_(req.numOS);
  if (!os) return json_({ success: false, code: 404, error: 'OS ' + req.numOS + ' não encontrada.' });
  if (user.papel === 'campo' &&
      String(os.data.responsavelCampo || '').trim().toLowerCase() !== user.email) {
    return json_({ success: false, code: 403, error: 'Esta OS não está atribuída a você.' });
  }
  if (!req.fotoBase64) return json_({ success: false, code: 400, error: 'Foto ausente.' });

  var folder = osFolder_(req.numOS);
  var blob = base64ToBlob_(req.fotoBase64, 'image/jpeg',
    'foto_' + timestampFile_() + '_' + (req.seq || 1) + '.jpg');
  var file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return json_({ success: true, fileId: file.getId(), url: thumbUrl_(file.getId()) });
}

function actionBaixa_(user, req) {
  requireRole_(user, ['encarregado', 'campo']);
  if (!req.descricaoServico) return json_({ success: false, code: 400, error: 'Descreva o serviço executado.' });
  if (!req.assinaturaBase64) return json_({ success: false, code: 400, error: 'Assinatura do solicitante ausente.' });

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var os = findOsRow_(req.numOS);
    if (!os) return json_({ success: false, code: 404, error: 'OS ' + req.numOS + ' não encontrada.' });
    if (user.papel === 'campo' &&
        String(os.data.responsavelCampo || '').trim().toLowerCase() !== user.email) {
      return json_({ success: false, code: 403, error: 'Esta OS não está atribuída a você.' });
    }

    var folder = osFolder_(req.numOS);
    var assinatura = folder.createFile(
      base64ToBlob_(req.assinaturaBase64, 'image/png', 'assinatura_' + timestampFile_() + '.png'));
    assinatura.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

    var hoje = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
    var fotosIds = (req.fotosIds || []).join(';');

    SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_BAIXAS).appendRow([
      String(req.numOS), new Date(), user.email, user.nome,
      String(req.descricaoServico), fotosIds, assinatura.getId(),
      String(req.nomeAssinante || ''), folder.getUrl(),
    ]);

    applyFields_(os, { statusAtual: 'Concluída', conclusao: hoje },
      ['statusAtual', 'conclusao'], user, 'baixa');
    audit_(user, 'baixa', req.numOS, 'baixa',
      '', 'Serviço executado por ' + user.nome + ' · assinado por ' + (req.nomeAssinante || '—'));
    appendLegacyLog_(os, user, 'BAIXA: ' + String(req.descricaoServico).slice(0, 120));

    return json_({ success: true, assinaturaId: assinatura.getId(), pasta: folder.getUrl() });
  } finally {
    lock.releaseLock();
  }
}

function actionAudit_(user, req) {
  var num = String(req.numOS || '');
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  var entries = [];
  var sh = ss.getSheetByName(SHEET_AUDIT);
  if (sh && sh.getLastRow() > 1) {
    var rows = sh.getRange(2, 1, sh.getLastRow() - 1, 8).getValues();
    for (var i = rows.length - 1; i >= 0 && entries.length < 100; i--) {
      if (String(rows[i][4]) === num) {
        entries.push({
          timestamp: formatTs_(rows[i][0]), email: rows[i][1], nome: rows[i][2],
          acao: rows[i][3], campo: rows[i][5],
          valorAntigo: String(rows[i][6]), valorNovo: String(rows[i][7]),
        });
      }
    }
  }

  var baixa = null;
  var bx = ss.getSheetByName(SHEET_BAIXAS);
  if (bx && bx.getLastRow() > 1) {
    var brows = bx.getRange(2, 1, bx.getLastRow() - 1, 9).getValues();
    for (var j = brows.length - 1; j >= 0; j--) {
      if (String(brows[j][0]) === num) {
        baixa = {
          dataHora: formatTs_(brows[j][1]), executorEmail: brows[j][2], executorNome: brows[j][3],
          descricaoServico: brows[j][4],
          fotos: String(brows[j][5] || '').split(';').filter(String).map(thumbUrl_),
          assinatura: brows[j][6] ? thumbUrl_(brows[j][6]) : '',
          nomeAssinante: brows[j][7], urlPasta: brows[j][8],
        };
        break;
      }
    }
  }
  return json_({ success: true, entries: entries, baixa: baixa });
}

function actionListUsers_(user) {
  requireRole_(user, ['encarregado']);
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_USERS);
  var out = [];
  if (sh && sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 4).getValues().forEach(function (r) {
      if (String(r[0]).trim()) {
        out.push({
          email: String(r[0]).trim().toLowerCase(), nome: String(r[1] || ''),
          papel: String(r[2] || '').trim().toLowerCase(),
          ativo: r[3] === true || String(r[3]).toUpperCase() === 'TRUE' || r[3] === 1,
        });
      }
    });
  }
  return json_({ success: true, users: out });
}

function actionAddUser_(user, req) {
  requireRole_(user, ['encarregado']);
  var email = String(req.email || '').trim().toLowerCase();
  var papel = String(req.papel || '').trim().toLowerCase();
  if (!email || email.indexOf('@') === -1) return json_({ success: false, code: 400, error: 'E-mail inválido.' });
  if (PAPEIS_VALIDOS.indexOf(papel) === -1) return json_({ success: false, code: 400, error: 'Papel inválido.' });
  if (findUser_(email)) return json_({ success: false, code: 400, error: 'Usuário já cadastrado.' });

  SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_USERS)
    .appendRow([email, String(req.nome || email), papel, true, new Date(), user.email]);
  audit_(user, 'addUser', '', 'usuario', '', email + ' (' + papel + ')');
  return json_({ success: true });
}

function actionUpdateUser_(user, req) {
  requireRole_(user, ['encarregado']);
  var alvo = findUser_(req.email);
  if (!alvo) return json_({ success: false, code: 404, error: 'Usuário não encontrado.' });

  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_USERS);
  var novoPapel = req.papel !== undefined ? String(req.papel).trim().toLowerCase() : alvo.papel;
  var novoAtivo = req.ativo !== undefined ? !!req.ativo : alvo.ativo;
  if (PAPEIS_VALIDOS.indexOf(novoPapel) === -1) return json_({ success: false, code: 400, error: 'Papel inválido.' });

  // Nunca deixar o sistema sem encarregado ativo.
  if (alvo.papel === 'encarregado' && (novoPapel !== 'encarregado' || !novoAtivo)) {
    if (countActiveEncarregados_() <= 1) {
      return json_({ success: false, code: 400, error: 'Não é possível remover o último encarregado ativo.' });
    }
  }

  if (novoPapel !== alvo.papel) {
    sh.getRange(alvo.row, 3).setValue(novoPapel);
    audit_(user, 'updateUser', '', 'papel:' + alvo.email, alvo.papel, novoPapel);
  }
  if (novoAtivo !== alvo.ativo) {
    sh.getRange(alvo.row, 4).setValue(novoAtivo);
    audit_(user, 'updateUser', '', 'ativo:' + alvo.email, String(alvo.ativo), String(novoAtivo));
  }
  return json_({ success: true });
}

function countActiveEncarregados_() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_USERS);
  if (!sh || sh.getLastRow() < 2) return 0;
  return sh.getRange(2, 1, sh.getLastRow() - 1, 4).getValues().filter(function (r) {
    return String(r[2]).trim().toLowerCase() === 'encarregado' &&
      (r[3] === true || String(r[3]).toUpperCase() === 'TRUE' || r[3] === 1);
  }).length;
}

// ── PLANILHA DE OSs ─────────────────────────────────────────────────────────
function osSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_OS);
  if (!sh) sh = ss.getSheets()[0]; // fallback: primeira aba
  return sh;
}

function headers_(sh) {
  return sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (h) {
    return String(h).trim();
  });
}

/** Lê todas as OSs como objetos { header: valor } (datas → yyyy-MM-dd). */
function readAllOs_() {
  var sh = osSheet_();
  var heads = headers_(sh);
  var list = [];
  if (sh.getLastRow() > 1) {
    var values = sh.getRange(2, 1, sh.getLastRow() - 1, heads.length).getValues();
    values.forEach(function (row) {
      var o = {};
      heads.forEach(function (h, c) {
        if (!h) return;
        var v = row[c];
        if (v instanceof Date) {
          v = Utilities.formatDate(v, Session.getScriptTimeZone(),
            (h === 'criadoEm' || h === 'atribuidoEm') ? 'dd/MM/yyyy' : 'yyyy-MM-dd');
        }
        o[h] = v === null || v === undefined ? '' : String(v);
      });
      list.push(o);
    });
  }
  return { sheet: sh, heads: heads, list: list };
}

/** Localiza a linha de uma OS pelo numOS. Retorna {sheet, heads, row, data} ou null. */
function findOsRow_(numOS) {
  var num = String(numOS || '').trim();
  if (!num) return null;
  var sh = osSheet_();
  var heads = headers_(sh);
  var col = heads.indexOf('numOS');
  if (col === -1) throw { code: 500, message: 'Coluna "numOS" não encontrada na aba de OSs.' };
  if (sh.getLastRow() < 2) return null;
  var nums = sh.getRange(2, col + 1, sh.getLastRow() - 1, 1).getValues();
  for (var i = 0; i < nums.length; i++) {
    if (String(nums[i][0]).trim() === num) {
      var row = i + 2;
      var vals = sh.getRange(row, 1, 1, heads.length).getValues()[0];
      var data = {};
      heads.forEach(function (h, c) {
        var v = vals[c];
        if (v instanceof Date) v = Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
        data[h] = v === null || v === undefined ? '' : String(v);
      });
      return { sheet: sh, heads: heads, row: row, data: data };
    }
  }
  return null;
}

function setCell_(os, campo, valor) {
  var col = os.heads.indexOf(campo);
  if (col === -1) {
    // Coluna ainda não existe (setup não rodou para ela) — cria no fim.
    os.sheet.getRange(1, os.sheet.getLastColumn() + 1).setValue(campo);
    os.heads.push(campo);
    col = os.heads.length - 1;
  }
  os.sheet.getRange(os.row, col + 1).setValue(valor);
  os.data[campo] = valor instanceof Date ? String(valor) : String(valor === null || valor === undefined ? '' : valor);
}

/**
 * Aplica campos permitidos de req na linha da OS, gravando UMA linha de
 * auditoria por campo efetivamente alterado (valor antigo lido da planilha).
 * Retorna a lista de campos alterados.
 */
function applyFields_(os, req, permitidos, user, acao) {
  var mudados = [];
  permitidos.forEach(function (campo) {
    if (req[campo] === undefined) return;
    var novo = String(req[campo] === null ? '' : req[campo]);
    var antigo = String(os.data[campo] === undefined ? '' : os.data[campo]);
    if (novo === antigo) return;
    setCell_(os, campo, novo);
    audit_(user, acao, os.data.numOS, campo, antigo, novo);
    mudados.push(campo);
  });
  return mudados;
}

function audit_(user, acao, numOS, campo, valorAntigo, valorNovo) {
  SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_AUDIT).appendRow([
    new Date(), user.email, user.nome, acao, String(numOS || ''),
    campo, String(valorAntigo), String(valorNovo),
  ]);
}

/** Mantém o campo texto historicoLog (legado) para retrocompatibilidade visual. */
function appendLegacyLog_(os, user, resumo) {
  if (os.heads.indexOf('historicoLog') === -1) return;
  var entry = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd/MM/yyyy HH:mm:ss') +
    ' | ' + user.nome + ' <' + user.email + '> | ' + resumo;
  var existing = os.data.historicoLog || '';
  setCell_(os, 'historicoLog', entry + (existing ? '\n' + existing : ''));
}

// ── DRIVE ───────────────────────────────────────────────────────────────────
function rootFolder_() {
  var id = PropertiesService.getScriptProperties().getProperty('DRIVE_FOLDER_ID');
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (e) { /* recria abaixo */ }
  }
  var it = DriveApp.getFoldersByName(DRIVE_ROOT_NAME);
  var folder = it.hasNext() ? it.next() : DriveApp.createFolder(DRIVE_ROOT_NAME);
  PropertiesService.getScriptProperties().setProperty('DRIVE_FOLDER_ID', folder.getId());
  return folder;
}

function osFolder_(numOS) {
  var root = rootFolder_();
  var name = 'OS_' + String(numOS).trim();
  var it = root.getFoldersByName(name);
  return it.hasNext() ? it.next() : root.createFolder(name);
}

function base64ToBlob_(dataUrlOrB64, mime, filename) {
  var b64 = String(dataUrlOrB64);
  var comma = b64.indexOf(',');
  if (b64.indexOf('data:') === 0 && comma !== -1) b64 = b64.slice(comma + 1);
  return Utilities.newBlob(Utilities.base64Decode(b64), mime, filename);
}

function thumbUrl_(fileId) {
  return 'https://drive.google.com/thumbnail?id=' + fileId + '&sz=w800';
}

// ── UTILITÁRIOS ─────────────────────────────────────────────────────────────
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function timestampFile_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyyMMdd_HHmmss');
}

function formatTs_(v) {
  if (v instanceof Date) {
    return Utilities.formatDate(v, Session.getScriptTimeZone(), 'dd/MM/yyyy HH:mm');
  }
  return String(v);
}
