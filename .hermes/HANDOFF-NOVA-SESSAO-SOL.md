# Handoff para nova sessão — Manutenção Campus Palmas

Data de consolidação: 28/07/2026
Projeto: `/opt/data/projects/manutencao-campus-palmas`
Staging reservado: `staging.manutencao.dnts.com.br`

## Prompt de retomada

> Trabalhe no projeto `/opt/data/projects/manutencao-campus-palmas` usando GPT-5.6 Sol via `openai-codex`. Leia primeiro `.hermes/HANDOFF-NOVA-SESSAO-SOL.md`, depois `docs/decisoes-mvp.md`, `docs/levantamento-materiais.md` e `.hermes/plans/2026-07-28_155649-saneamento-contexto-continuacao-mvp.md`. Retome a Fatia 5 por TDD. Não publique a staging ainda. Primeiro corrija o bloqueador de validação estrutural de evidências JPEG/PNG/PDF, rode a suíte completa e peça revisão independente. Depois atualize o handoff de pré-publicação. Preserve rigorosamente a separação entre `pucmpe` e `campo`, não exponha credenciais e não declare nada pronto sem execução e verificação reais.

## Estado verificado na entrega

Comandos executados:

```bash
npm test
node --check src/server.js
node --check src/repository.js
node --check public/app.js
node --check public/service-worker.js
git diff --check
```

Resultado real:

- 36 testes aprovados;
- 0 falhas;
- sintaxe dos quatro arquivos validada;
- `git diff --check` sem erro;
- toda a árvore aparece como não rastreada no Git (`git status --short` mostra `??`), portanto criar uma linha de base/commit protegido antes de qualquer publicação ou refatoração ampla.

## Modelo configurado

Configuração persistida em `/opt/data/config.yaml`:

- principal: `gpt-5.6-sol`;
- provider: `openai-codex`;
- delegação: `gpt-5.6-sol` via `openai-codex`.

O gateway não foi reiniciado dentro da sessão anterior porque isso encerraria o processo antes da confirmação. Reiniciar o gateway e abrir uma nova sessão para carregar a configuração.

## Arquitetura atual

- Node.js 22, módulos ES;
- `node:sqlite`, sem dependências npm externas;
- servidor/API: `src/server.js`;
- persistência e migrações: `src/repository.js`;
- autenticação: `src/auth-service.js` e `src/security.js`;
- importação legada: `src/import-work-orders.js` e `src/legacy-workbook.js`;
- painel: `public/app.html`, `public/app.css`, `public/app.js`;
- offline: `public/service-worker.js` e IndexedDB no frontend;
- testes: `test/*.test.js`;
- execução local: `docker-compose.yml`, porta interna 3000 e bind local 3104;
- staging: `docker-compose.staging.yml`, Traefik e TLS para `staging.manutencao.dnts.com.br`.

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

## Bloqueador restante antes da staging

A função `hasExpectedFileSignature()` em `src/server.js` ainda valida apenas prefixos:

- JPEG: `FF D8 FF`;
- PNG: assinatura de oito bytes;
- PDF: `%PDF-`.

A revisão independente considerou isso insuficiente porque conteúdo truncado ou arbitrário prefixado pode ser aceito. O teste atual chega a aceitar quatro bytes como JPEG.

Próxima fatia obrigatória, em TDD:

1. escrever testes negativos para JPEG/PNG/PDF truncados;
2. validar estrutura/decodificação real com abordagem compatível com o container;
3. manter limite de 5 MiB e armazenamento privado;
4. validar caso positivo com arquivos mínimos realmente válidos;
5. rodar teste focal, suíte completa, checagens de sintaxe e whitespace;
6. solicitar revisão independente focada no upload;
7. somente se não houver bloqueador, preparar publicação da staging.

Não tratar magic bytes isolados como validação estrutural suficiente.

## Requisito visual solicitado pelo Lucas

A versão publicada precisa exibir a descrição da OS diretamente na listagem principal. Em telas estreitas pode haver truncamento visual, desde que o texto completo fique disponível em detalhe/expansão acessível. O painel legado atualmente publicado não representa o MVP operacional novo.

## Publicação

A staging ainda não foi publicada nem deve ser declarada acessível.

Configuração preparada em `docker-compose.staging.yml`:

- host `staging.manutencao.dnts.com.br`;
- HTTPS via Traefik/Let's Encrypt;
- volume isolado `manutencao_staging_runtime`;
- rede privada interna.

Antes de publicar:

- corrigir validação estrutural dos uploads;
- repetir revisão de segurança;
- criar baseline Git/commit protegido;
- verificar DNS, rede `traefik-public`, HTTPS e health check no VPS;
- fazer bootstrap administrativo sem registrar credenciais em arquivo/log;
- importar base em banco isolado e verificar contagens/integridade;
- testar login, shell, descrição da OS e fluxo por papéis;
- provar reinício com persistência do SQLite;
- manter rollback e backup verificados.

## Arquivos-fonte de verdade

1. `docs/decisoes-mvp.md`;
2. `docs/levantamento-materiais.md`;
3. `.hermes/plans/2026-07-28_155649-saneamento-contexto-continuacao-mvp.md`;
4. este handoff;
5. implementação e testes atuais.

Em caso de divergência, atualizar primeiro a decisão/documentação, depois escrever teste e só então alterar o código.
