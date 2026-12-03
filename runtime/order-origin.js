'use strict';
async function enrich(c,orders){const quoteIds=[...new Set(orders.map(x=>Number(x.quote_id)).filter(Number.isSafeInteger))],versionIds=[...new Set(orders.map(x=>Number(x.quote_version_id)).filter(Number.isSafeInteger))];
 const quotes=new Map(quoteIds.length?(await c.db.query("SELECT id,data->>'number' AS number FROM tx11_records WHERE company_id=$1 AND type='quote' AND id=ANY($2::bigint[])",[c.cid,quoteIds])).rows.map(x=>[Number(x.id),x.number]):[]),versions=new Map(versionIds.length?(await c.db.query("SELECT id,data->>'version' AS version FROM tx11_records WHERE company_id=$1 AND type='quote_version' AND id=ANY($2::bigint[])",[c.cid,versionIds])).rows.map(x=>[Number(x.id),Number(x.version)]):[]);
 for(const order of orders){order.quote_number=quotes.get(Number(order.quote_id))||null;order.quote_revision=versions.get(Number(order.quote_version_id))||null}return orders;
}
module.exports={enrich};
