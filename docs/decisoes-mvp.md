# Decisões consolidadas do MVP

## Papéis

- `administrador`: gestão de acessos e supervisão integral.
- `encarregado`: coordena serviços, atribui equipe, prepara orçamento e libera execução.
- `pucmpe`: back-office interno da Prefeitura Universitária. Pode abrir e editar OSs, preparar/enviar orçamento e realizar decisões administrativas que forem explicitamente liberadas. Não é equipe de campo.
- `campo`: pedreiros, eletricistas, técnicos, ajudantes e prestadores da contratada. Recebe atribuições, realiza vistoria, executa e dá baixa com evidências. Não abre, edita ou envia orçamento sem permissão específica futura.
- `visualizador`: consulta.

## Fluxo de OS

1. Back-office PU-CMPE abre/edita OS e o encarregado atribui um ou mais profissionais de campo.
2. Campo vistoria; se necessário, registra levantamento de materiais, equipamentos e serviços terceirizados, inclusive por áudio assistido que vira rascunho revisável.
3. Encarregado/PU-CMPE prepara orçamento versionado e anexa documentação privada.
4. PU-CMPE analisa: aprova, reprova ou solicita ajustes com comentário.
5. Após aprovação: aquisição, confirmação de disponibilidade, retorno para execução.
6. Qualquer membro de campo designado pode concluir a OS com evidências; a atividade é creditada nas métricas de todos os membros designados.

## Produtividade operacional (não financeira)

- O relatório mede **atividades concluídas**: cada integrante de campo designado em uma OS concluída recebe um crédito operacional, inclusive nas OSs coletivas.
- O total da equipe apresenta tanto créditos de atividade quanto o número de OSs únicas concluídas, evitando interpretar créditos coletivos como quantidade financeira de OSs.
- Administrador e encarregado podem escolher data inicial e final, consultar o recorte por colaborador e ver a série semanal. O MVP não calcula remuneração, valor, peso ou pagamento.

## Visualização de OS no painel

- A listagem operacional publicada deve exibir a **descrição da OS** de forma direta, sem exigir que o usuário abra uma tela secundária.
- O detalhamento da OS continua acessível por ação explícita, exibindo a descrição completa e os demais dados operacionais.
- Em telas estreitas, a descrição pode ser truncada visualmente, desde que o texto completo fique disponível por expansão, detalhe ou equivalente acessível.

## Princípios técnicos

- APIs, comandos, eventos e estados versionáveis e auditáveis para integração futura de agentes.
- Ações financeiras/operacionais exigem permissão e guardam autor, data/hora, justificativa e versão.
- Evidências e anexos devem usar armazenamento privado, nunca URLs públicas como autorização.
