# Runbook de publicação verificável da staging

Última preparação: 28/07/2026
Host: `staging.manutencao.dnts.com.br`
VPS: `2.25.201.233`
Diretório preparado: `/docker/manutencao-campus-palmas`

## Estado preparado, sem cutover

- fonte e runbook transferidos; o commit preparado é registrado em `/docker/manutencao-campus-palmas/.prepared-commit`;
- `docker compose -f docker-compose.staging.yml config -q`: aprovado;
- imagem: `manutencao-campus-palmas:pre-staging`;
- image ID: `sha256:2761c02775c0574325fcb5997dfef62d0dcf2b95113ccf2c271606de52536097`;
- container isolado, sem Traefik: health `200`, upload JPEG `201`, descrição da OS presente na listagem e tentativa de abertura de OS por `campo` negada com `403`;
- runtime confirmado com UID `1000`, diretório de evidências `0700` e arquivo de evidência `0600`;
- volumes de preflight removidos após o teste;
- DNS já passa pela Cloudflare, mas o HTTPS público ainda falha no handshake porque o router/certificado de staging não foi ativado;
- o serviço de staging não foi iniciado.

## Gate antes do cutover

- [x] 40/40 testes locais;
- [x] revisão independente final sem bloqueadores;
- [x] build real no VPS;
- [x] preflight isolado com persistência, upload e RBAC;
- [x] rollback local validado a partir de arquivo somente leitura;
- [ ] publicar branch/tag no GitHub e confirmar proteção remota;
- [ ] obter aprovação explícita para o cutover;
- [ ] confirmar backup dos volumes imediatamente antes de substituir uma staging existente;

## Cutover, somente após autorização

```bash
ssh -i /opt/data/.ssh/id_ed25519_diana_host root@2.25.201.233
cd /docker/manutencao-campus-palmas

docker compose -p manutencao-campus-palmas -f docker-compose.staging.yml config -q
docker compose -p manutencao-campus-palmas -f docker-compose.staging.yml up -d --build

docker compose -p manutencao-campus-palmas -f docker-compose.staging.yml ps
docker compose -p manutencao-campus-palmas -f docker-compose.staging.yml logs --tail=100 manutencao
```

Não persistir credenciais no Compose. Para o primeiro administrador, gerar os valores fora do histórico do shell e executar uma única vez:

```bash
docker compose -p manutencao-campus-palmas -f docker-compose.staging.yml exec \
  -e BOOTSTRAP_ADMIN_NAME \
  -e BOOTSTRAP_ADMIN_EMAIL \
  -e BOOTSTRAP_ADMIN_PASSWORD \
  manutencao node src/bootstrap-admin.js
```

## Importação isolada

A fonte oficial validada permanece fora do Git. Copiar o XLSX para um caminho privado `0600` no VPS e montar somente durante a execução:

```bash
docker compose -p manutencao-campus-palmas -f docker-compose.staging.yml run --rm \
  -v /root/private/manutencao-fonte.xlsx:/import/fonte.xlsx:ro \
  manutencao node --input-type=module -e '
    import { createRepository } from "./src/repository.js";
    import { importLegacyXlsx } from "./src/import-legacy.js";
    const repository = createRepository({ filename: process.env.DATABASE_PATH });
    repository.initialize();
    console.log(importLegacyXlsx({ repository, filename: "/import/fonte.xlsx" }));
  '
```

Conferir o relatório esperado e a listagem. A referência atual é 876 linhas de OS e 869 números distintos; o total importado pode refletir a regra idempotente documentada, não deve ser presumido sem ler o relatório real.

## Verificação pública

```bash
bash ops/verify-staging.sh
```

Depois, executar smoke autenticado sem registrar cookies ou senhas:

1. administrador abre uma OS e vê a descrição na listagem;
2. `pucmpe` abre/edita OS e opera orçamento;
3. `campo` recebe `403` ao abrir, editar ou orçar;
4. `campo` designado aceita, envia evidência e conclui conforme o estado permitido;
5. reiniciar o container e confirmar sessões/dados/evidências persistidos;
6. confirmar que caminhos de evidências não são servidos diretamente.

## Rollback

Antes de mudanças posteriores, parar a aplicação e gerar cópia consistente dos dois volumes. Para rollback de código, restaurar o artefato validado:

```text
/opt/data/backups/manutencao-campus-palmas/pre-staging-fatia-5-20260728.tar.gz
SHA-256: 051f4a50d7bee1d843d30a7172e6c91e6a14f5114fbd549b45c2328eab91130a
```

Recriar a imagem a partir do artefato e reanexar os volumes preservados. Nunca remover volumes como procedimento de rollback.

## Watchdog preparado

Script: `ops/manutencao-staging-watchdog.sh`. Ele é silencioso quando saudável e apenas alerta após duas falhas. Não foi instalado nem agendado porque a staging ainda não foi publicada.
