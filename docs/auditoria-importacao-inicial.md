# Auditoria da base inicial para migração

> Fonte analisada localmente em 28 de julho de 2026. Este documento contém somente metadados e achados técnicos, sem reproduzir dados pessoais das OSs.

## Arquivo utilizado

- Planilha XLSX de força-tarefa de edificações e ordens de serviço, fornecida pelo responsável pelo projeto.
- O CSV correspondente contém somente o cadastro de edificações. A planilha XLSX contém também a aba de OSs e será a fonte de migração.

## Estrutura identificada

| Aba | Uso na nova aplicação |
|---|---|
| `Edificações por Quadrante` | Cadastro mestre de prédios, quadrantes e características físicas |
| `Resumo por Quadrante` | Referência para indicadores, não é fonte transacional |
| `Ordens de Serviço` | Fonte inicial das OSs e de parte do histórico operacional |
| `Usuarios` | Referência histórica; não migrar credenciais nem confiar em papéis sem recriação no novo sistema |
| `Auditoria` | Referência de trilha histórica, a preservar quando houver chave de OS válida |
| `Baixas` | Referência histórica de baixas e evidências, a migrar apenas com política de acesso definida |

## Volume e integridade observados

- Cadastro de edificações: **71** registros.
- OSs com número preenchido: **876** registros na versão mais recente enviada.
- Números de OS distintos: **869**.
- Foram identificados números de OS repetidos e registros com o valor textual `Sem número`. A importação não pode simplesmente impor unicidade sem uma regra de consolidação ou versionamento.
- Há registros cujo `Status Atual` está vazio; o importador deverá aplicar uma regra explícita, preservando sempre o valor original.
- Datas aparecem em formatos mistos: texto brasileiro, serial de Excel e texto de data/hora com fuso. O importador deve normalizar para UTC e guardar o valor bruto de origem para rastreabilidade.
- Foram observados sinais de codificação corrompida em alguns textos legados. A migração deve normalizar UTF-8 quando possível, sem apagar o valor bruto.

## Mapeamento inicial de OS

| Coluna de origem | Campo de destino proposto |
|---|---|
| `Nº OS` | `ordem.numero_origem` |
| `Cód. Prédio`, `Prédio`, `Quadrante` | vínculo com `edificacao` |
| `Sala` | `ordem.local_descricao` |
| `Tipo de Área` | `ordem.categoria` |
| `Solicitante` | `ordem.solicitante_nome` |
| `Status Original`, `Status Atual` | status de origem e status operacional normalizado |
| `SC Nº`, `SC Status`, `SC Valor (R$)` | dados de suprimento/aquisição vinculados à OS |
| `Descrição` | `ordem.descricao` |
| `Criado em`, `Início do Atendimento`, `Data de Conclusão` | marcos temporais da OS |
| `Equipe Designada`, `Responsável pela última atualização` | histórico operacional; não vira usuário autenticado automaticamente |
| `Histórico de atualizações` | eventos históricos de auditoria |
| atribuição de campo | atribuição inicial, quando válida |

## Regras de segurança da migração

1. A planilha original permanece fora do repositório Git e não será publicada.
2. Credenciais, links de Drive e dados pessoais não serão copiados para documentação ou interface pública.
3. O sistema novo não reutilizará credenciais da aba histórica `Usuarios`; o primeiro administrador será criado por procedimento seguro no ambiente de produção.
4. Arquivos de evidência serão acessados somente após autorização pela aplicação, nunca por URL pública direta.
5. A primeira carga será executada de modo idempotente, com relatório de importação, prévia de conflitos e possibilidade de reprocessamento.

## Próxima etapa técnica

Construir o novo serviço com banco próprio, autenticação local e importador versionado. Antes da carga definitiva, o importador deve gerar uma prévia com: totais inseridos, OSs duplicadas, datas inválidas, status normalizados e itens que exigem revisão manual.
