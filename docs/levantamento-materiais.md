# Levantamento de materiais, orçamento e liberação de execução

## Objetivo

Permitir que a equipe de campo registre, após vistoria in loco, os recursos necessários para executar uma OS que não possa ser resolvida imediatamente. O levantamento fundamenta o orçamento do encarregado, a aprovação pela PU-CMPE e a aquisição antes do retorno para execução e baixa.

## Fluxo operacional

1. OS atribuída à equipe de campo.
2. Um membro designado realiza a vistoria.
3. Se houver impedimento de recursos, ele registra um levantamento com itens de material, ferramenta/equipamento ou serviço terceirizado.
4. A OS fica em `aguardando_orcamento` e não pode ser baixada.
5. O encarregado preenche a proposta de orçamento no sistema ou anexa o documento orçamentário, com versão, observações e valor total quando aplicável.
6. A equipe interna da PU-CMPE avalia a proposta no próprio sistema: aprova ou devolve com solicitação de ajustes registrada.
7. Havendo devolução, o encarregado recebe a pendência, revisa a proposta e envia uma nova versão para análise.
8. Após aprovação, a empresa realiza a aquisição. A OS fica em `aguardando_aquisicao`.
9. Com materiais/serviços disponíveis, o encarregado confirma disponibilidade e libera a execução, retornando a OS para `em_atendimento`.
10. Qualquer membro designado executa e dá baixa com evidências. A conclusão credita produtividade a todos os membros atribuídos.

## Papéis

| Papel | Ação |
|---|---|
| Campo designado | Criar e complementar levantamento; registrar vistoria e justificativa. |
| Encarregado | Consolidar orçamento, encaminhar e confirmar disponibilidade/aquisição. |
| Administrador | Mesmas ações do encarregado e auditoria. |
| PU-CMPE | Aprovar ou reprovar orçamento em etapa própria, com decisão registrada. |
| Visualizador | Somente consulta. |

## Vistoria por áudio assistida

Na página mobile da equipe de campo, um membro designado poderá gravar um relato da vistoria. O arquivo será enviado como evidência privada, transcrito e convertido em **rascunho estruturado** de levantamento: materiais, ferramentas/equipamentos, serviços terceirizados, quantidades sugeridas e observações. A pessoa de campo deverá revisar e confirmar ou corrigir esse rascunho antes de enviá-lo.

Para custo-benefício, o fluxo previsto é transcrição local quando disponível (Whisper) e extração estruturada por LLM somente após a transcrição. Isso reduz custo, preserva melhor o áudio operacional e evita que um modelo decida ou envie orçamento autonomamente.

## Integração orientada a agentes

Todos os fluxos do MVP serão desenhados como comandos e eventos auditáveis, com APIs autenticadas, estados explícitos, IDs estáveis e contratos versionáveis. Um agente poderá, conforme permissão atribuída, preparar rascunhos, classificar levantamentos, consolidar proposta de orçamento, sinalizar pendências e sugerir decisões. Ações com efeito operacional ou financeiro — envio, aprovação, aquisição, baixa e mudança de estado — exigirão a autorização prevista para o papel humano ou agente delegado, mantendo autor, justificativa, versão e data/hora.

## Orçamento e revisão interna

O orçamento terá uma página própria por OS, acessível ao encarregado e ao administrador. Cada envio cria uma versão, com itens, valor total, justificativa e anexos privados. A equipe interna PU-CMPE analisa a versão atual e pode aprovar ou devolver com comentário obrigatório. Uma devolução não apaga versões anteriores, mantendo a trilha de negociação e ajustes.

Estados da proposta: `rascunho`, `em_analise`, `ajustes_solicitados`, `aprovada` e `reprovada`.

## Itens do levantamento

Cada item registra tipo (`material`, `ferramenta_equipamento` ou `servico_terceirizado`), descrição, unidade, quantidade, fornecedor/observação opcional e custo estimado quando conhecido.

## Regras de aceite

- Apenas membro atualmente designado pode abrir levantamento para a OS.
- Uma OS com levantamento aberto não pode ser concluída antes da liberação de execução.
- Toda transição de orçamento, aprovação, aquisição e liberação precisa de autor, data/hora e observação auditáveis.
- A baixa preserva autor e evidências, e a métrica de atividade concluída é creditada a todos os participantes designados.
- Evidências devem ser armazenadas com chave privada; URLs públicas não são aceitas como fonte de autorização.
