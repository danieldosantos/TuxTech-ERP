'use strict';
const {sum}=require('./core');
function message(selected,customer,companyName){const money=x=>Number(x).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});const text='Olá, '+customer.name+'. Segue o resumo dos valores em aberto com '+companyName+':\n\n'+selected.map(x=>'- '+x.origin+' · '+x.number+(x.sequence?' · '+(x.label||'Parcela '+x.sequence):'')+'\n  Vencimento: '+(x.due_date?x.due_date.split('-').reverse().join('/'):'não definido')+' · '+(x.overdue?'Em atraso':'Em aberto')+'\n  Saldo: '+money(x.balance)).join('\n\n')+'\n\nTotal selecionado: '+money(sum(selected.map(x=>x.balance)))+'\nSe já realizou o pagamento, envie o comprovante para conferirmos. Obrigado!';
return text;}
module.exports={message};
