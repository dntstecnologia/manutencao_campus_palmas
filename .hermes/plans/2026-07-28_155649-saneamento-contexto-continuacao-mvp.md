# Saneamento de contexto e continuidade do MVP — Plano

> **Para Hermes:** usar este arquivo como briefing de retomada; cada alteração de código deve seguir TDD e ser validada antes de avançar.

**Objetivo:** reduzir ruído desta sessão, consolidar decisões inegociáveis e retomar o MVP por fatias verticais sem voltar a confundir back-office PU-CMPE e equipe operacional de campo.

**Arquitetura atual:** Node.js com `node:sqlite`, autenticação própria e APIs HTTP em `src/server.js`; persistência em `src/repository.js`; testes em `test/*.test.js`. As decisões funcionais vivem em `docs/decisoes-mvp.md` e o fluxo de orçamento em `docs/levantamento-materiais.md`.

---

## 1. Fonte única de verdade

Antes de qualquer implementação, ler nesta ordem:

1. `docs/decisoes-mvp.md` — papéis, fluxo e princípios agent-friendly;
2. `docs/levantamento-materiais.md` — vistoria, orçamento, revisão, aquisição e execução;
3. `src/repository.js` — schema e operações disponíveis;
4. `src/server.js` — rotas e regras efetivas de autorização;
5. testes relacionados em `test/repository.test.js` e `test/server.test.js`.

Nunca usar a conversa como fonte exclusiva quando houver divergência: atualizar primeiro a documentação de decisão e depois o código/testes.

## 2. Decisões invariáveis de acesso

| Papel | Natureza | Limites atuais |
|---|---|---|
| `administrador` | gestão do sistema | aprova acessos e supervisiona tudo |
| `pucmpe` | back-office da PU-CMPE | abre, edita e conduz tratamento administrativo/orçamentário da OS |
| `encarregado` | coordenação | atribui equipe, coordena orçamento, aquisição e liberação |
| `campo` | execução contratada | recebe OS, vistoria, executa e dá baixa com evidências |
| `visualizador` | consulta | leitura apenas |

**Regra obrigatória:** `pucmpe` e `campo` não são sinônimos. Não alterar permissões de um pelo outro. Qualquer expansão de acesso exige teste positivo para o papel autorizado e teste negativo para o papel não autorizado.

## 3. Estado realmente implementado

- autenticação própria, registros pendentes e aprovação administrativa;
- importação, listagem, busca e detalhe de OS;
- abertura/edição de OS para administrador, encarregado e PU-CMPE;
- atribuição de uma OS para vários membros de campo;
- fila de OS atribuídas;
- persistência inicial de baixa coletiva e crédito individual de atividade;
- levantamento de materiais;
- orçamento versionado, anexos referenciados e revisão persistida;
- envio de orçamento pelo back-office PU-CMPE, administrador ou encarregado;
- revisão de orçamento por API, com comentário obrigatório, trilha de auditoria, transição para aquisição após aprovação e liberação auditável de execução por administrador/encarregado;
- bloqueio de baixa quando a OS está em `aguardando_orcamento` ou `aguardando_aquisicao`;
- relatório de produtividade operacional por colaborador/equipe/período, com série semanal;
- segregação HTTP comprovada: `campo` recebe `403` para abrir, editar ou enviar orçamento; `pucmpe` realiza essas ações com sucesso;
- migração idempotente da restrição de papéis em bancos SQLite legados, preservando os registros de `users` e habilitando `pucmpe`.

**Importante:** parte desses recursos existe somente na camada de repositório/API. Não declarar uma função “pronta no painel” até testar o fluxo HTTP e a interface correspondente.

## 4. Backlog priorizado em fatias verticais

### Fatias 1 — corrigir e consolidar autorização — concluída em 28/07/2026

- [x] O teste HTTP confirma que `campo` recebe `403` ao abrir, editar ou enviar orçamento.
- [x] O teste HTTP confirma que `pucmpe` abre, edita e envia orçamento com sucesso.
- [x] A falha real da migração legada foi reproduzida: `CHECK constraint failed` ao promover uma conta existente para `pucmpe`.
- [x] `src/repository.js` reconstrói somente a tabela `users` quando o schema antigo não contém `pucmpe`, preserva os dados e deixa o novo papel utilizável.
- [x] Validação executada: testes focalizados, `npm test` com 20 testes verdes e `git diff --check` sem saída.

**Arquivos alterados:** `src/repository.js`, `test/repository.test.js`, `test/server.test.js`.

### Fatias 2 — orçamento completo por API — concluída em 28/07/2026

- [x] `GET /api/work-orders/:id/budgets` lista as versões de orçamento de uma OS autorizada.
- [x] `GET /api/work-orders/:id/budgets/:version` retorna os detalhes, anexos privados referenciados e o histórico de revisões.
- [x] `POST /api/work-orders/:id/budgets/:version/reviews` permite `aprovada`, `reprovada` e `ajustes_solicitados`, exigindo comentário.
- [x] A revisão é restrita a `pucmpe` e `administrador`; consulta de orçamento é restrita ao back-office, encarregado ou administrador.
- [x] Submissão, revisão e transição para `aguardando_aquisicao` geram/preservam registros auditáveis.
- [x] Validação executada: `npm test` com 22 testes verdes e verificação de whitespace sem saída.

**Arquivos alterados:** `src/repository.js`, `src/server.js`, `test/server.test.js`.

### Fatias 3 — telas de orçamento — concluída em 28/07/2026

- [x] A interface operacional saiu de `src/server.js` e foi separada em `public/app.html`, `public/app.css` e `public/app.js`.
- [x] `/app` continua protegido por sessão e carrega assets estáticos próprios; o JavaScript é servido em `/assets/app.js`.
- [x] A tela permite selecionar uma OS, listar e abrir versões de orçamento, enviar justificativa/valor/chaves de anexos privados e consultar o histórico de revisões.
- [x] A revisão oferece aprovação, reprovação e solicitação de ajustes com comentário obrigatório; os controles são desabilitados no cliente para papéis não revisores e a API preserva a autorização efetiva.
- [x] Validação executada: teste HTTP focal dos assets, `node --check` dos scripts, `npm test` com 23 testes verdes e `git diff --check` sem saída.

**Arquivos alterados:** `src/server.js`, `public/app.html`, `public/app.css`, `public/app.js`, `test/server.test.js`.

### Fatias 4 — campo mobile e execução — concluída em 28/07/2026

- [x] `campo` acessa exclusivamente a fila privada de OSs atribuídas e pode aceitar somente a própria atribuição por `POST /api/work-orders/:id/accept`.
- [x] O painel mobile oferece aceite, levantamento estruturado de um item por envio e baixa da OS aceita.
- [x] `POST /api/work-orders/:id/material-surveys` exige membro designado, vistoria e item válido; persiste o levantamento, registra auditoria e move a OS para `aguardando_orcamento`.
- [x] Upload privado de evidência em `POST /api/work-orders/:id/evidence`: somente membro designado, JPG/PNG/PDF, até 5 MB, nome saneado, armazenamento fora da área pública e metadados persistidos.
- [x] `POST /api/work-orders/:id/complete` exige nota de execução e chave(s) privada(s); qualquer designado pode concluir e todos os designados recebem crédito de atividade.
- [x] Eventos auditáveis: `work_order.accepted`, `material_survey.recorded`, `evidence.uploaded` e `work_order.completed`.
- [x] A baixa exige GPS do dispositivo: latitude, longitude, precisão (até 100 m) e instante da captura; a coordenada fica persistida junto à baixa e às evidências da OS.
- [x] O painel mobile usa `navigator.geolocation` com alta precisão e apresenta um pin seguro no OpenStreetMap antes da confirmação da baixa. O serviço só segue após a permissão de localização e precisão aceitável.
- [x] A migração do SQLite adiciona as colunas geográficas automaticamente em bases já existentes.
- [x] Contingência offline: uma baixa sem conexão guarda no IndexedDB do próprio dispositivo a nota, arquivos de evidência, GPS, data de captura e usuário responsável; o envio é retomado ao reconectar ou reabrir o painel autenticado.
- [x] O shell autenticado recebe cache local por Service Worker e mostra a contagem de sincronizações pendentes. Registros pendentes somente sincronizam para o mesmo usuário de campo que os criou.
- [x] Validação executada: testes focalizados, `npm test` com 28 testes verdes, `node --check` e `git diff --check` sem saída.

**Arquivos alterados:** `src/server.js`, `src/repository.js`, `public/app.html`, `public/app.js`, `test/server.test.js`, `test/repository.test.js`.

**Adiado explicitamente:** integração de áudio assistido permanece para uma fatia posterior: upload privado → transcrição → rascunho estruturado → confirmação humana.

### Fatias 5 — produtividade e publicação — em andamento

- [ ] Definir com a PU-CMPE a fórmula de pagamento: atividade, unidade, hora, peso ou combinação.
- [x] Criar relatório operacional por colaborador/equipe/período, sem cálculo financeiro: `GET /api/reports/field-productivity?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD` retorna créditos por pessoa, créditos/OSs únicas da equipe e série semanal, com semanas sem atividade zeradas.
- [x] O painel de administrador/encarregado permite selecionar data inicial/final, exibir o consolidado, tabela por colaborador e gráfico de barras semana a semana.
- [x] Bloquear a baixa enquanto a OS estiver em `aguardando_orcamento` ou `aguardando_aquisicao`; a API devolve `WORK_ORDER_NOT_READY_FOR_COMPLETION`.
- [x] Após aprovação, permitir somente a administrador ou encarregado confirmar disponibilidade com observação e liberar a execução por `POST /api/work-orders/:id/release-execution`, registrando `work_order.execution_released`.
- [x] Revisão de segurança e teste manual: a baixa exige aceite e evidência privada realmente vinculada à mesma OS/autor; revisão de orçamento impede autoaprovação e decisões repetidas; edição genérica não altera status; CSP permite somente scripts próprios/inline necessários; fluxo administrativo de atribuição a campo foi validado no navegador.
- [x] Hardening inicial: tentativas inválidas de login são limitadas a cinco por origem/e-mail em 15 minutos; o contador usa chave hash persistida no SQLite, é limpo após login válido e permanece bloqueado após reinício do servidor.
- [x] Regressão de reinício adicionada: cinco credenciais inválidas, reinício do servidor com o mesmo banco, sexta tentativa continua retornando `429 LOGIN_THROTTLED`.
- [ ] Resolver o bloqueador restante da revisão independente antes da staging: validação estrutural real de JPEG/PNG/PDF (assinatura isolada não basta).
- [ ] Criar baseline Git/commit protegido: a árvore atual aparece integralmente como não rastreada e não oferece rollback confiável.
- [ ] Publicar staging verificável com HTTPS, credenciais administrativas iniciais seguras, importação isolada da base e roteiro de homologação.
- [ ] Fazer cutover de produção somente após homologação e confirmação explícita do Lucas.

**Validação atual (28/07/2026):** `npm test` com 36 testes verdes; `node --check` em servidor, repositório, frontend e Service Worker; `git diff --check` sem erro. Handoff da nova sessão: `.hermes/HANDOFF-NOVA-SESSAO-SOL.md`.

## 5. Ritual de trabalho por mudança

1. Atualizar esta decisão ou o documento de fluxo se a regra mudou.
2. Escrever o teste de aceitação menor possível.
3. Rodar o teste e registrar falha real.
4. Implementar o mínimo para passar.
5. Rodar o teste focal, depois `npm test` e `git diff --check`.
6. Informar somente o que foi validado de fato, distinguindo API, persistência e UI.
7. Ao encerrar uma sessão, atualizar a seção “Estado realmente implementado” e o backlog deste arquivo.

## 6. Como saneiar a conversa atual

1. Tomar este arquivo e `docs/decisoes-mvp.md` como handoff persistente.
2. Abrir uma nova sessão após confirmar que o resumo reflete as decisões acima.
3. Na nova sessão, iniciar com: “Retomar o plano `.hermes/plans/2026-07-28_155649-saneamento-contexto-continuacao-mvp.md`, começar pela Fatia 1.”
4. Não transportar transcrições longas, credenciais, tentativas falhas ou explicações repetidas para a nova janela.
5. Antes de implementar qualquer permissão, repetir a matriz de papéis e citar o arquivo de decisão.

## Verificação de retomada

```bash
npm test && git diff --check
```

Resultado esperado: suíte verde e sem erro de whitespace. Depois, executar apenas a primeira tarefa pendente da Fatia 1.
