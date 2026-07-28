# MVP · Sistema de Manutenção do Câmpus de Palmas

> Escopo registrado a partir da priorização do responsável pelo projeto em 28 de julho de 2026.

## Objetivo

Converter o protótipo atual em um sistema web operacional para gestão de ordens de serviço (OS), com acesso controlado, rastreabilidade e operação de campo pelo celular.

## Prioridade de entrega

### P1 — Usuários, login e aprovação administrativa

- Cadastro público de solicitação de acesso com nome, e-mail e senha.
- Senhas armazenadas somente como hash forte, nunca em texto puro.
- Conta inicia como `pendente` e não pode acessar dados até aprovação de um administrador.
- Administrador pode aprovar, bloquear, reativar e definir papel do usuário.
- Papéis iniciais:
  - `administrador`: aprova usuários, gere permissões e consulta auditoria;
  - `encarregado`: gere e distribui OSs;
  - `campo`: recebe, executa e dá baixa nas OSs atribuídas;
  - `visualizador`: consulta sem alterar.
- Sessão autenticada, encerramento de sessão e recuperação de senha deverão constar do desenho técnico.
- Toda mudança de papel, aprovação e bloqueio deve gerar auditoria.

**Aceite:** uma conta recém-criada não acessa o sistema; após aprovação por administrador, acessa apenas as funcionalidades do seu papel.

### P2 — OSs existentes: leitura e edição

- Importar ou conectar as OSs que já existem na fonte atual de dados.
- Preservar um identificador único por OS e o histórico de alterações.
- Listagem, busca, filtros, visualização detalhada e edição por usuários autorizados.
- Alterações registram usuário, data/hora, campo, valor anterior e novo valor.

**Aceite:** um encarregado encontra uma OS existente, altera campos permitidos e vê a alteração registrada na auditoria; um visualizador não consegue alterar.

### P3 — Abertura de novas OSs

- Formulário para registrar nova solicitação de manutenção.
- Campos mínimos a confirmar conforme a base existente: prédio, ambiente/sala, área, solicitante, descrição, prioridade e anexos iniciais quando necessários.
- Nova OS recebe identificador único, status inicial e registro de criação.

**Aceite:** usuário autorizado abre uma nova OS e ela aparece imediatamente na lista e no Kanban com histórico de criação.

### P4 — Módulo de campo mobile

- Interface mobile-first, otimizada para uso em celular.
- O encarregado atribui OS a profissional/equipe de campo.
- O profissional recebe e visualiza apenas OSs atribuídas a ele.
- A equipe pode aceitar a OS, iniciar o atendimento e dar baixa.
- A baixa requer descrição do serviço executado e permite fotos, assinatura/aprovação e demais comprovações definidas no fluxo.
- Evidências devem ser protegidas por autorização da aplicação, sem links públicos diretos.

**Aceite:** em celular, um usuário de campo aceita uma OS atribuída, envia comprovações e conclui a baixa; o encarregado visualiza status, evidências e trilha de auditoria.

## Premissas adotadas

- O novo MVP substituirá o login exclusivamente Google do protótipo por credenciais próprias (login e senha) com aprovação administrativa.
- O Apps Script/Google Sheets atual será tratado como possível fonte de migração, não como dependência obrigatória do produto final.
- A aplicação será publicada em infraestrutura independente da `.dnts`, com autenticação, auditoria e armazenamento controlados pelo serviço.

## Informação necessária antes da integração de dados

1. Onde está o banco/fonte das OSs atuais: planilha, sistema, banco SQL, arquivo ou API.
2. Como acessar uma cópia de teste sem dados pessoais desnecessários.
3. Campos obrigatórios, chave única e regras de status da base atual.
4. Confirmação do domínio de publicação desejado.

## Fora do primeiro corte

- Integrações externas não necessárias para os quatro fluxos prioritários.
- Relatórios avançados, indicadores gerenciais e automações de notificação, salvo se forem imprescindíveis para a operação inicial.
