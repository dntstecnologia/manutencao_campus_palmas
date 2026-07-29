# Força-Tarefa de Manutenção · Câmpus de Palmas (UFT)

Aplicação web independente para acompanhamento das ordens de serviço de manutenção predial do Câmpus de Palmas.

## Arquitetura

- servidor e API em Node.js (`node:http`);
- banco SQLite em volume Docker persistente;
- interface HTML/CSS/JavaScript servida pela própria aplicação;
- autenticação própria, sessão opaca em cookie `HttpOnly`/`Secure`, RBAC e auditoria;
- evidências em armazenamento privado persistente;
- XLSX legado usado somente como fonte de importação transacional.

## Desenvolvimento

```bash
npm ci
npm test
docker compose up -d --build
```

Variáveis e volumes estão documentados em `.env.example` e nos arquivos Compose. A publicação da staging e o procedimento de backup, importação, verificação e rollback ficam em [`docs/staging-runbook.md`](docs/staging-runbook.md).

## Fonte legada validada

A aba `Ordens de Serviço` da fonte entregue contém 1.149 linhas físicas: 876 registros úteis e 273 linhas vazias. O importador ignora linhas totalmente vazias, mantém as chaves legadas estáveis e preserva campos operacionais editados pela aplicação em reimportações.