# Handoff para nova sessão — Manutenção Campus Palmas

Data de consolidação: 28/07/2026
Projeto: `/opt/data/projects/manutencao-campus-palmas`
Staging reservado: `manutencao-staging.dnts.com.br`

## Prompt de retomada

> Trabalhe no projeto `/opt/data/projects/manutencao-campus-palmas` usando GPT-5.6 Sol via `openai-codex`. Leia primeiro `.hermes/HANDOFF-NOVA-SESSAO-SOL.md`, depois `docs/decisoes-mvp.md`, `docs/levantamento-materiais.md` e `.hermes/plans/2026-07-28_155649-saneamento-contexto-continuacao-mvp.md`. A staging está publicada e verificada em `manutencao-staging.dnts.com.br`. Preserve rigorosamente a separação entre `pucmpe` e `campo`, não exponha credenciais e não declare mudanças prontas sem execução e verificação reais.

## Estado verificado na entrega

Comandos executados:

```bash
npm test
for file in src/*.js public/*.js test/*.js; do node --check "$file"; done
git diff --check
npm audit --omit=dev --audit-level=high
```

Resultado real:

- 40 testes aprovados;
- 0 falhas;
- sintaxe de todos os arquivos JavaScript validada;
- `git diff --check` sem erro;
- `npm audit` com 0 vulnerabilidades;
- revisão independente final aprovada sem bloqueadores altos;
- baseline de código criado no commit `68dd0f3` na branch `baseline/pre-staging-fatia-5-20260728`;
- tag local `pre-staging-fatia-5-20260728` criada e rollback validado com 40/40 testes a partir do arquivo somente leitura `/opt/data/backups/manutencao-campus-palmas/pre-staging-fatia-5-20260728.tar.gz` (`SHA-256 051f4a50d7bee1d843d30a7172e6c91e6a14f5114fbd549b45c2328eab91130a`);
- GitHub CLI autenticado como `dntstecnologia`; branch/tag de baseline publicadas e verificadas;
- branch `baseline/pre-staging-fatia-5-20260728` protegida com admins sujeitos às regras, histórico linear, force-push e exclusão bloqueados e branch travada para escrita;
- código da staging marcado por `staging-live-20260728`; o commit operacional exato é registrado em `/docker/manutencao-campus-palmas/.prepared-commit`, com PR de entrega `https://github.com/dntstecnologia/manutencao_campus_palmas/pull/2` já integrado na `main` protegida.

## Modelo configurado

Configuração persistida em `/opt/data/config.yaml`:

- principal: `gpt-5.6-sol`;
- provider: `openai-codex`;
- delegação: `gpt-5.6-sol` via `openai-codex`.

O gateway não foi reiniciado dentro da sessão anterior porque isso encerraria o processo antes da confirmação. Reiniciar o gateway e abrir uma nova sessão para carregar a configuração.

## Arquitetura atual

- Node.js 22, módulos ES;
- `node:sqlite` e parsers locais `jpeg-js`, `pngjs` e `pdf-lib`, com versões exatas no lockfile;
- servidor/API: `src/server.js`;
- persistência e migrações: `src/repository.js`;
- autenticação: `src/auth-service.js` e `src/security.js`;
- importação legada: `src/import-legacy.js`, `src/xlsx-reader.js` e `src/legacy-normalizer.js`;
- painel: `public/app.html`, `public/app.css`, `public/app.js`;
- offline: `public/service-worker.js` e IndexedDB no frontend;
- testes: `test/*.test.js`;
- execução local: `docker-compose.yml`, porta interna 3000 e bind local 3104;
- staging: `docker-compose.staging.yml`, Traefik e TLS para `manutencao-staging.dnts.com.br`.

## Regras funcionais invariáveis

| Papel | Responsabilidade |
|---|---|
| `administrador` | gestão de acesso e supervisão integral |
| `encarregado` | atribuição da equipe, coordenação, aquisição e liberação |
| `pucmpe` | back-office: abre/edita OS e conduz orçamento; não é campo |
| `campo` | aceita atribuição, vistoria, executa e dá baixa com evidências |
| `visualizador` | consulta apenas |

Regras críticas:

- `pucmpe` e `campo` nunca são equivalentes;
- qualquer designado de campo pode dar baixa, mas todos os designados recebem crédito operacional;
- baixa exige aceite prévio, evidência privada vinculada à mesma OS/autor e GPS com precisão de até 100 m;
- OS em `aguardando_orcamento` ou `aguardando_aquisicao` não pode ser concluída;
- autor do orçamento não pode revisar a própria proposta;
- edição genérica da OS não pode alterar status;
- produtividade é indicador operacional, sem fórmula financeira nesta fase;
- staging e produção exigem aprovação humana; produção somente após homologação de Lucas.

## O que está implementado

- registro pendente, aprovação administrativa, login e sessão opaca HttpOnly;
- importação idempotente da planilha original;
- listagem, busca, detalhe, abertura e edição de OS;
- atribuição pela API e pela interface administrativa;
- fila privada de campo e aceite da atribuição;
- levantamento estruturado de materiais;
- orçamento versionado, anexos e revisão auditável;
- aprovação, aquisição e liberação da execução;
- upload privado de evidências de até 5 MiB;
- baixa com nota, evidências vinculadas e GPS;
- fila offline por usuário no IndexedDB e Service Worker;
- relatório de produtividade por pessoa, equipe, período e semana;
- CSP ajustada para scripts próprios;
- fluxo administrativo de cadastro, aprovação, criação de OS e atribuição validado no navegador.

## Segurança corrigida

- conclusão exige atribuição aceita;
- evidências usadas na baixa pertencem à mesma OS e ao mesmo autor;
- orçamento não admite autoaprovação nem nova decisão após decisão final;
- rota genérica de edição não altera status;
- login limita cinco falhas em quinze minutos;
- o throttle de login agora persiste no SQLite em `login_failures`;
- a chave persistida é um hash de origem + e-mail normalizado;
- teste de regressão comprova que o bloqueio permanece após reiniciar o servidor;
- login válido limpa as falhas da chave correspondente.

## Fatia 5 e revisão de segurança

Concluído por TDD:

- JPEG validado estruturalmente e rejeitado quando contém bytes após o EOI real ou imagens concatenadas;
- PNG decodificado com CRC, dimensões/pixels limitados e interlace rejeitado;
- PDF parseado fail-closed, com limite de páginas, rejeição de criptografia e inspeção de objetos/names descomprimidos para conteúdo ativo;
- parsers isolados em workers com timeout, limites de memória, concorrência máxima de 2 e fila máxima de 8;
- `Content-Length` e streaming limitados a 5 MiB;
- quotas por autor/OS e global revalidadas e reservadas dentro de `BEGIN IMMEDIATE`;
- estado e atribuição da OS revalidados na mesma transação da persistência e auditoria;
- chaves UUID com extensão derivada, diretórios `0700`, arquivos `0600` e cleanup em falha;
- evidências em volume privado separado do SQLite;
- runtime Compose com rootfs somente leitura, `cap_drop`, `no-new-privileges`, limites de CPU/memória/PIDs e healthcheck.

A revisão independente final retornou `passed=true`, sem preocupações de segurança ou erros lógicos bloqueadores. A execução real do container no VPS passou, incluindo health, upload, RBAC, permissões, importação idempotente e persistência após restart.

## Requisito visual solicitado pelo Lucas

A versão publicada precisa exibir a descrição da OS diretamente na listagem principal. Em telas estreitas pode haver truncamento visual, desde que o texto completo fique disponível em detalhe/expansão acessível. O painel legado atualmente publicado não representa o MVP operacional novo.

## Publicação

A staging está publicada em `https://manutencao-staging.dnts.com.br`, com HTTPS e health públicos verificados.

Configuração preparada em `docker-compose.staging.yml`:

- host `manutencao-staging.dnts.com.br`;
- HTTPS via Traefik/Let's Encrypt;
- volumes isolados `manutencao_staging_runtime` e `manutencao_staging_evidence`;
- rede privada interna.

Configuração e evidências de preflight: `docs/staging-runbook.md`.

Verificações concluídas no cutover:

- branch/tag publicadas, baseline remoto protegido e rollback local validado;
- DNS, rede `traefik-public`, HTTPS e health verificados no VPS;
- imagem executada no host, com escrita privada em `/app/evidence` pelo UID `node`;
- primeira conta administrativa ativada por registro HTTPS e promoção auditada, sem acesso do agente à senha;
- base importada duas vezes de forma idempotente: 60 edificações e 1.149 OSs;
- descrição da OS e fluxo por papéis verificados no preflight;
- restart preservou integralmente SQLite e contagens;
- watchdog no-agent `2dff653479bd` executado e verificado em estado `ok`.

## Arquivos-fonte de verdade

1. `docs/decisoes-mvp.md`;
2. `docs/levantamento-materiais.md`;
3. `.hermes/plans/2026-07-28_155649-saneamento-contexto-continuacao-mvp.md`;
4. este handoff;
5. implementação e testes atuais.

Em caso de divergência, atualizar primeiro a decisão/documentação, depois escrever teste e só então alterar o código.
