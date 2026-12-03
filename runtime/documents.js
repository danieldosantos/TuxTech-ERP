'use strict';
// CNPJ: Receita Federal, manual-dv-cnpj.pdf (ASCII - 48, pesos 2..9).
const {must}=require('./core');
const compact=v=>String(v||'').trim().toUpperCase().replace(/[.\-/\s]/g,'');
function cpf(v){if(!/^\d{11}$/.test(v)||/^(\d)\1+$/.test(v))return false;for(let n=9;n<=10;n++){const sum=[...v.slice(0,n)].reduce((s,x,i)=>s+Number(x)*(n+1-i),0),r=sum%11,d=r<2?0:11-r;if(d!==Number(v[n]))return false}return true}
function cnpj(v){if(!/^[A-Z0-9]{12}\d{2}$/.test(v)||/^(\d)\1+$/.test(v))return false;for(let n=12;n<=13;n++){let total=0,weight=2;for(let i=n-1;i>=0;i--){total+=(v.charCodeAt(i)-48)*weight;weight=weight===9?2:weight+1}const r=total%11;if((r<2?0:11-r)!==Number(v[n]))return false}return true}
function key(data){const value=compact(data.document);if(!value)return '';return (data.person_type==='estrangeiro'?String(data.country||'').toUpperCase():'BR')+':'+value}
function validate(input,{old,required=false,company=false}={}){const raw=String(input.document||'').trim(),type=company?'pj':input.person_type||'pf',country=String(input.country||'BR').trim().toUpperCase();must(['pf','pj','estrangeiro'].includes(type),'Selecione o tipo de pessoa.','person_type');must(/^[A-Z]{2}$/.test(country),'Informe o país com duas letras.','country');if(type==='estrangeiro')must(country!=='BR','Informe o país do documento estrangeiro.','country');const value=compact(raw);must(!required||value,'Informe o documento.','document');let valid=!value;
 if(value)valid=type==='estrangeiro'?raw.length<=80&&/^[\p{L}\p{N}.\-/\s]+$/u.test(raw):type==='pf'?cpf(value):cnpj(value);
 // Histórico inválido não é reescrito em uma alteração de telefone/nome.
 const unchanged=old&&value===compact(old.document)&&type===(old.person_type||'pf')&&country===String(old.country||'BR').toUpperCase();must(valid||unchanged,'Documento inválido: confira o tipo e os dígitos verificadores.','document');return {document:valid?value:old.document,person_type:type,country:type==='estrangeiro'?country:'BR',document_needs_review:!valid};}
async function unique(c,type,data,id){const k=key(data);if(!k)return;must(!(await c.list(type,x=>Number(x.id)!==Number(id)&&key(x)===k)).length,'Documento já cadastrado neste cadastro, inclusive entre arquivados.','document',409)}
module.exports={compact,cpf,cnpj,key,validate,unique};
