// Order the authorized menu after all modules have contributed their entries.
const structuredNavigationBefore=app.computed.navigationGroups;
const structuredNavigation=[
 ['Visão geral',['/dashboard','/bi','/assistente']],
 ['Comercial',['/cadastros/clientes','/crm','/produtos','/servicos','/precificacao','/orcamento-grafico','/orcamentos','/vendas','/contratos','/portal-clientes']],
 ['Produção e entregas',['/producao-cadastros/produtos','/producao-cadastros/operacoes','/planejamento','/pcp','/producao','/os','/qualidade','/expedicao']],
 ['Estoque e compras',['/cadastros/unidades','/cadastros/insumos','/cadastros/fornecedores','/suprimentos','/compras','/estoque','/estoque/locais','/estoque/sobras','/devolucoes']],
 ['Financeiro',['/relatorios/financeiro','/financeiro/gestao','/financeiro/asaas','/financeiro/acordos','/cobrancas','/financeiro/aprovacoes','/comissoes','/producao-cadastros/despesas']],
 ['Atendimento',['/contatos','/whatsapp','/atendimento/respostas','/atendimento/historico','/atendimento/acoes','/atendimento/automacoes']],
 ['Relatórios e indicadores',['/relatorios/comercial','/relatorios','/relatorios/atendimento','/atendimento/indicadores','/relatorios/piloto']],
 ['Administração',['/empresa','/equipe','/importacao','/integracoes/email','/integracoes/asaas','/administracao/auditoria','/settings/profile','/settings/security','/seguranca/sessoes']]
];
app.computed.navigationGroups=function(){
 const previous=structuredNavigationBefore.call(this),available=new Map(previous.flatMap(g=>g.items.map(item=>[item[0],item]))),used=new Set();
 const result=structuredNavigation.map(([title,routes])=>({title,items:routes.filter(route=>available.has(route)&&!used.has(route)).map(route=>{used.add(route);return available.get(route);})})).filter(g=>g.items.length);
 // Preserve new module links until they receive an explicit place in the menu.
 for(const group of previous){const items=group.items.filter(item=>!used.has(item[0])&&(used.add(item[0]),true));if(!items.length)continue;const target=result.find(g=>g.title===group.title);if(target)target.items.push(...items);else result.push({...group,items});}
 return result;
};
