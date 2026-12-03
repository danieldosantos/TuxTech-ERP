'use strict';
const normalize=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR').replace(/\s+/g,' ').trim();
function matches(row,q){const term=normalize(q);if(!term)return true;const keys=['name','title','number','customer','party_name','supplier_name','product_name','code','sku','email','phone','document','symbol','contact_name','city'];const values=keys.map(k=>row[k]);values.push(row.party?.name,row.snapshot?.customer?.name);return normalize(values.filter(x=>x!=null&&typeof x!=='object').join(' ')).includes(term)}
function sql(expression){return `regexp_replace(lower(translate(coalesce(${expression},''),'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç','AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc')),'\\s+',' ','g')`}
module.exports={normalize,matches,sql};
