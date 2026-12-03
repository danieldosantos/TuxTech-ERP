# TuxTech ERP

ERP web para gráficas e empresas que produzem sob encomenda. O sistema acompanha o trabalho do orçamento à cobrança, com cadastros e permissões por empresa.

- **Comercial e portal do cliente** — orçamento gráfico com cálculo de consumo e custos, propostas, vendas, contratos, CRM, comissões e aprovação de arte.
- **Produção, estoque e compras** — ordens de serviço, planejamento e controle da produção (PCP), apontamento, qualidade, reservas de material, reposição, compras e entregas.
- **Financeiro e gestão** — contas a pagar e a receber, parcelamento, créditos, estornos, conciliação e painéis gerenciais.
- **Atendimento e integrações** — WhatsApp por empresa via Evolution API, com ficha do cliente vinculada à conversa e acesso a orçamentos, vendas, ordens de serviço e contratos. Inclui integração de recebíveis com Asaas e assistente de IA opcional que consulta dados conforme as permissões do usuário.

## Status atual

A versão nas fontes é **2026.12.02-atendimento-ficha-cliente**. O pacote de implantação foi validado com testes locais e dados de demonstração. [Versão nas fontes](runtime/release.json)

| Área | Evidência registrada | Pendente |
| --- | --- | --- |
| Instalação de demonstração | Em 18/10/2026, após atualização, passaram 61 consultas autenticadas, 71 verificações de renderização e 16 conferências de dados de demonstração. | Confirmar a versão em execução e validar os fluxos completos com os responsáveis. |
| Operação e financeiro | Ciclo integrado e regras de cálculo conferidos em ensaios isolados. | Aceite dos responsáveis em ambiente real, incluindo conferência das regras e validação das telas restantes. |
| Backup e atualização | Recuperação de cópia isolada demonstrada. A tentativa de restauração Docker ficou bloqueada por falta de acesso ao daemon. | Ensaiar a restauração dos volumes e medir tempo e perda de dados recuperáveis. |
| Segurança e capacidade | Há testes de concorrência em PostgreSQL real. Em ensaio com dados sintéticos, quatro rotas somaram 800 requisições sem erro, com p95 de até 656 ms nas etapas de carga. | Revisão independente, validação de capacidade na infraestrutura de destino e ativação de alertas e suporte. |
| Asaas | Configuração e ciclo de recebíveis Pix/boleto implementados, incluindo emissão, baixa vinculada, cancelamento, estorno e recuperação de falhas. O provedor foi simulado nos testes. | Homologar no Sandbox real, testar a concorrência específica da integração e obter aceite financeiro. O envio em produção segue bloqueado. |
| WhatsApp e IA | Conexão WhatsApp consultada como aberta na instalação de demonstração. O assistente de IA foi testado com provedor simulado. | Validar envio e recebimento no WhatsApp e testar o assistente com o provedor configurado. |


## Estrutura e implantação

A aplicação usa Node-RED e PostgreSQL, com Redis e Evolution API para o WhatsApp. A [stack Docker Compose](01_STACK_PRODUCAO.yml) incorpora o runtime, as migrações SQL e o flow. O [flow Node-RED](02_FLOW_ERP.json) serve de referência para inspeção ou importação manual. O código-fonte está em `runtime/` e `ui/`, os testes em `tests/` e a especificação da API em [API_V1.openapi.json](API_V1.openapi.json).

Para uma instalação nova com Docker Compose v2 ou Portainer, preencha os marcadores `PREENCHA_...` na stack, configure `TUXTECH_PUBLIC_URL` com o endereço usado no navegador e preserve os volumes persistentes. Com Compose, valide e inicie a stack na raiz do repositório.

```sh
docker compose -f 01_STACK_PRODUCAO.yml config --quiet
docker compose -f 01_STACK_PRODUCAO.yml up -d
```

Abra `http://IP_DO_SERVIDOR:1880/dashboard/tuxtech` para cadastrar a primeira empresa e seu administrador. A stack já instala o flow automaticamente. Em uma instalação existente, preserve as credenciais e faça backup dos volumes antes de atualizar.

- [Configuração do WhatsApp por empresa](docs/WHATSAPP_EVOLUTION.md)
