# Força-Tarefa de Manutenção · Câmpus de Palmas (UFT)

Sistema de acompanhamento e monitoramento das atividades de manutenção predial
do Câmpus de Palmas da UFT.

- **Front-end**: `index.html` — página única estática (pode ser servida pelo GitHub Pages).
- **Backend**: `apps_script_backend.gs` — Google Apps Script vinculado à planilha
  de OSs. Fotos e assinaturas são salvas no Google Drive.

## Funcionalidades

| Papel | O que faz |
|---|---|
| **encarregado** | Dashboard completo: edita OS, move no Kanban, **atribui OS do dia à equipe de campo**, gerencia usuários, vê auditoria e evidências |
| **campo** | Visão mobile "Minhas OS de hoje": inicia atendimento e **dá baixa com descrição, fotos e assinatura do solicitante** |
| **visualizador** | Somente leitura do dashboard |

- Login **apenas com conta Google**; o backend valida o token e só aceita
  e-mails cadastrados na aba `Usuarios`.
- **Auditoria completa**: toda alteração gera linhas na aba `Auditoria`
  (quem, quando, qual campo, valor antigo → novo).
- Modo demonstração (sem backend) disponível na tela de login, com escolha de papel.

---

## 1. Estrutura da planilha

A planilha do Google que já contém as OSs passa a ter 4 abas:

### Aba `OSs` (a existente — a primeira aba é usada se não houver uma chamada "OSs")
Cabeçalhos esperados na linha 1 (os nomes precisam ser exatamente estes):

```
quadrante | codigoPredio | numOS | predio | sala | area | solicitante | status |
statusAtual | inicio | equipe | conclusao | descricao | criadoEm | historicoLog |
responsavelCampo | dataProgramada | atribuidoPor | atribuidoEm
```

As 4 últimas colunas (atribuição) e `historicoLog` são criadas automaticamente
pelo `setup()`. **`numOS` deve ser único** — é a chave de sincronização.

### Aba `Usuarios` (criada pelo `setup()`)
```
email | nome | papel | ativo | criadoEm | criadoPor
```
`papel` ∈ `encarregado`, `campo`, `visualizador` · `ativo` = TRUE/FALSE.

### Aba `Auditoria` (criada pelo `setup()`)
```
timestamp | email | nome | acao | numOS | campo | valorAntigo | valorNovo
```
Uma linha por campo alterado. Não edite manualmente.

### Aba `Baixas` (criada pelo `setup()`)
```
numOS | dataHora | executorEmail | executorNome | descricaoServico | fotosIds |
assinaturaId | nomeAssinante | urlPasta
```

---

## 2. Implantação do backend (Apps Script)

1. Abra a planilha das OSs → **Extensões → Apps Script**.
2. Apague o conteúdo existente e cole o arquivo **`apps_script_backend.gs`** deste repositório.
3. Se a aba de OSs não se chamar `OSs`, ajuste a constante `SHEET_OS` no topo do arquivo.
4. No editor, selecione a função **`setup`** e clique **Executar** (autorize as permissões).
   Isso cria as abas novas, a pasta `UFT-Manutencao-Evidencias` no Drive e cadastra
   o dono da planilha como primeiro `encarregado`.
5. Cadastre os demais usuários na aba `Usuarios` (ou depois pelo próprio dashboard,
   botão **👥 Usuários**). **Faça isso antes de divulgar o sistema** — quem não
   estiver na aba é bloqueado no login.
6. **Implantar → Nova implantação → App da Web**:
   - Executar como: **Eu**
   - Quem pode acessar: **Qualquer pessoa**
7. Copie a URL (`https://script.google.com/macros/s/.../exec`) e cole no dashboard
   (botão **⚙ Configurar**).

> ⚠️ **Atualizações futuras do script**: use **Gerenciar implantações → ✏️ →
> Versão: Nova versão → Implantar**. Criar uma "Nova implantação" gera **outra URL**
> e todos os usuários teriam que reconfigurar.

> ℹ️ "Quem pode acessar: Qualquer pessoa" é necessário para o navegador conseguir
> chamar o script, mas **os dados não ficam expostos**: o GET não retorna dados e
> toda ação exige um token Google válido de um e-mail cadastrado e ativo.

---

## 3. Google Cloud Console (login Google)

O login usa o Client ID definido no `index.html` e no `apps_script_backend.gs`
(constante `CLIENT_ID` — os dois devem ser iguais).

No [Google Cloud Console](https://console.cloud.google.com/apis/credentials),
no OAuth Client ID usado, adicione em **Authorized JavaScript origins**:

- o domínio onde o dashboard é servido (ex.: `https://SEUUSUARIO.github.io`);
- `http://localhost` e `http://localhost:8000` (para testes locais).

Sem isso o botão "Entrar com o Google" não aparece/falha silenciosamente.

---

## 4. Evidências no Drive

Cada baixa cria/usa a pasta `UFT-Manutencao-Evidencias/OS_<numOS>/` com:
- `foto_<data>_<n>.jpg` — fotos tiradas em campo (comprimidas no celular);
- `assinatura_<data>.png` — assinatura do solicitante feita na tela.

Os arquivos são criados com acesso **"qualquer pessoa com o link" (visualizar)**
para que as miniaturas apareçam no dashboard. Se preferir mais restrição, remova
as chamadas `setSharing(...)` no `apps_script_backend.gs` — as imagens passarão a
exigir login Google com acesso ao Drive do dono para serem vistas.

---

## 5. Segurança e rastreabilidade

- O formulário de login por nome/e-mail (sem senha) foi **removido** — apenas Google Sign-In.
- O token de login expira em ~1 hora; o sistema renova automaticamente e, se não
  conseguir, pede novo login **sem perder o que estava sendo digitado**.
- O backend nunca confia no front: papel, campos permitidos e OSs permitidas são
  verificados no servidor a cada requisição.
- Valores antigos da auditoria são lidos da planilha no momento da gravação —
  o front não consegue adulterá-los.
- `LockService` serializa gravações concorrentes.

## 6. Testar sem backend

Abra o `index.html` e use **"Explorar em modo demonstração"** na tela de login,
escolhendo o papel (encarregado / campo / visualizador). Todas as telas — inclusive
a baixa com foto e assinatura — funcionam localmente, sem gravar nada.
