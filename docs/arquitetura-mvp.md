# Arquitetura técnica do MVP

## Decisão

O protótipo Apps Script será substituído por uma aplicação web autônoma, executável em contêiner:

- **Servidor e API:** Node.js sem dependências externas, usando `node:http`.
- **Banco:** SQLite local ao serviço, com backup e volume Docker persistente.
- **Interface:** HTML/CSS/JavaScript servido pelo próprio processo, sem CDN.
- **Sessão:** token opaco aleatório, armazenado somente como hash no banco e enviado em cookie `HttpOnly`, `Secure` em produção e `SameSite=Lax`.
- **Senhas:** derivação `scrypt` com salt exclusivo; nunca persistir nem registrar senha em claro.
- **Evidências:** armazenamento local privado no volume do serviço, entregue somente por rota autenticada e autorizada. Integração a armazenamento de objetos pode substituir esse volume posteriormente.

## Entidades essenciais

| Entidade | Responsabilidade |
|---|---|
| `users` | identidade local, papel, estado de aprovação e hash de senha |
| `sessions` | sessões opacas, hashadas e revogáveis |
| `facilities` | edificações importadas |
| `work_orders` | OSs importadas e novas |
| `work_order_events` | histórico operacional e auditoria de status/atribuições |
| `evidence` | metadados de comprovantes privados |
| `audit_events` | trilha imutável de ações administrativas e operacionais |
| `import_runs` | relatório rastreável de cada carga de origem |

## Papéis e autorização

| Ação | Administrador | Encarregado | Campo | Visualizador |
|---|---:|---:|---:|---:|
| Aprovar/bloquear usuários | ✓ | — | — | — |
| Consultar OSs | ✓ | ✓ | apenas atribuídas | ✓ |
| Criar/editar OS | ✓ | ✓ | baixa atribuída | — |
| Atribuir OS | ✓ | ✓ | — | — |
| Consultar auditoria | ✓ | ✓, relacionada à OS | — | — |

## Importação

O importador será separado do serviço HTTP, executado localmente dentro do contêiner ou com o banco montado. Ele deve:

1. preservar a planilha de origem em local externo ao Git;
2. criar/atualizar edificações por código de origem;
3. criar OSs com `numero_origem` quando existente;
4. atribuir uma chave de legado estável a registros sem número ou duplicados;
5. registrar normalizações e conflitos em `import_runs`;
6. poder ser executado de novo sem duplicar registros.

## Segurança e operação

- Sem dependência de Google, Apps Script ou TI/UFT.
- Variáveis sensíveis somente via ambiente ou secret manager; `.env` é ignorado pelo Git.
- Primeiro administrador criado uma única vez por comando explícito, sem sobrescrever usuários existentes.
- Banco e evidências ficam em volumes persistentes, com rotina de backup antes do cutover.
- Migração definitiva somente após prévia, conferência de totais, validação de permissões e aceite do responsável.
