'use strict';

const {integer, must} = require('./core');
const attendance = require('./attendance-access');
const search = require('./search');

const recordTypes = {
  quote: {label: 'Orçamento', route: '/orcamentos'},
  sale: {label: 'Venda', route: '/vendas'},
  order: {label: 'Ordem de serviço', route: '/os'},
  service_contract: {label: 'Contrato', route: '/contratos'},
};

const customerMatch = `CASE WHEN type='service_contract' THEN
  data->>'direction'='receber' AND data#>>'{party,id}'=$2
  ELSE COALESCE(NULLIF(data->>'customer_id',''),data#>>'{snapshot,customer,id}')=$2 END`;

function summary({id, type, data}) {
  const definition = recordTypes[type];
  return {
    id: Number(id), type, label: definition.label, path: definition.route + '/' + id,
    number: data.number || '#' + id, title: data.title || '', status: data.status || '',
  };
}

async function related(c, customerId, linkedId) {
  const {rows} = await c.db.query(`
    SELECT id,type,data FROM (
      SELECT id,type,data,row_number() OVER (PARTITION BY type ORDER BY id DESC) AS position
      FROM tx11_records
      WHERE company_id=$1 AND ${customerMatch} AND type=ANY($3::text[])
    ) records WHERE position<=5 OR id=$4
    ORDER BY (id=$4) DESC NULLS LAST,id DESC`, [c.cid, String(customerId), Object.keys(recordTypes), linkedId]);
  return rows.map(summary);
}

async function route(c, r) {
  const match = r.path.match(/^\/atendimento\/conversas\/(\d+)\/cliente(?:\/(buscar))?$/);
  if (!match) return;
  c.allow('vendas');
  const id = integer(match[1], 'conversation_id', 1, Number.MAX_SAFE_INTEGER);
  const findingCustomer = match[2] === 'buscar';
  must(r.method === 'GET' || (!findingCustomer && r.method === 'POST'), 'Método inválido.', null, 405);
  if (r.method === 'POST') {
    await c.db.query('SELECT cv.id FROM tx_wa_conversations cv JOIN tx11_whatsapp_instances wi ON wi.instance_name=cv.instance_name WHERE wi.company_id=$1 AND cv.id=$2 FOR UPDATE OF cv', [c.cid, id]);
  }
  const conversation = await attendance.check(c, id);
  if (findingCustomer) {
    const term = search.normalize(String(r.query?.q || '').slice(0, 120));
    if (term.length < 2) return {customers: []};
    const phone = /^[+().\d\s-]+$/.test(term) ? term.replace(/\D/g, '') : '';
    const result = await c.db.query(`
      SELECT id,data->>'name' AS name,data->>'phone' AS phone,data->>'email' AS email
      FROM tx11_records
      WHERE company_id=$1 AND type='clientes' AND data->>'active' IS DISTINCT FROM 'false'
        AND (strpos(${search.sql("concat_ws(' ',data->>'name',data->>'email',data->>'phone')")},$2)>0 OR (length($3)>=2 AND strpos(regexp_replace(data->>'phone','[^0-9]','','g'),$3)>0))
      ORDER BY lower(data->>'name'),id LIMIT 12`, [c.cid, term, phone]);
    return {customers: result.rows.map(row => ({...row, id: Number(row.id)}))};
  }

  const current = (await c.db.query(`
    SELECT id,data FROM tx11_records
    WHERE company_id=$1 AND type='attendance_customer' AND data->>'conversation_id'=$2
    ORDER BY id DESC LIMIT 1`, [c.cid, String(id)])).rows[0];
  const context = current?.data || {};
  if (r.method === 'POST') {
    await require('./whatsapp-outbox').active(c, conversation.instance_name);
    const b = r.body || {};
    c.revision(b, context.revision || 0);
    const customer = b.customer_id == null ? null : await c.get('clientes', b.customer_id);
    must(!customer || customer.active !== false || customer.id === context.customer_id, 'Selecione um cliente ativo.', 'customer_id');
    const recordId = b.record_id == null ? null : integer(b.record_id, 'record_id', 1, Number.MAX_SAFE_INTEGER);
    if (recordId) {
      must(customer, 'Vincule o cliente primeiro.', 'customer_id');
      const {rows} = await c.db.query(`
        SELECT id FROM tx11_records
        WHERE company_id=$1 AND ${customerMatch} AND type=ANY($3::text[]) AND id=$4`,
        [c.cid, String(customer.id), Object.keys(recordTypes), recordId]);
      must(rows.length, 'Este registro não pertence ao cliente selecionado.', 'record_id', 422);
    }
    const data = {conversation_id: id, customer_id: customer?.id ?? null, record_id: recordId, revision: (context.revision || 0) + 1};
    await c.put('attendance_customer', data, current?.id);
    await c.audit('atendimento.cliente_vinculado', 'conversa:'+id, {before: context, after: data});
    return {revision: data.revision};
  }

  const {rows: [contact]} = await c.db.query(`
    SELECT full_name,email FROM tx_wa_contacts WHERE instance_name=$1 AND phone=$2`,
    [conversation.instance_name, conversation.phone]);
  const {rows: [customer]} = context.customer_id ? await c.db.query(`
    SELECT id,data->>'name' AS name,data->>'email' AS email,data->>'phone' AS phone,
      data->>'active' IS DISTINCT FROM 'false' AS active
    FROM tx11_records WHERE company_id=$1 AND type='clientes' AND id=$2`, [c.cid, context.customer_id]) : {rows: []};
  const records = customer ? await related(c, customer.id, context.record_id ?? null) : [];
  return {
    contact: {name: contact?.full_name || conversation.display_name, email: contact?.email, phone: conversation.phone},
    customer: customer ? {...customer, id: Number(customer.id)} : null,
    records, linkedRecordId: context.record_id ?? null, revision: context.revision || 0,
  };
}

module.exports = {route};
