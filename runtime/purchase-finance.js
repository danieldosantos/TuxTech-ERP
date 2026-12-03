'use strict';
const {D, str, sum, must, reason, date, today, integer} = require('./core');

// The obligation belongs to the confirmed order, never to each stock receipt.
// Existing orders without a schedule remain visible using the same fallback.
function schedule(order) {
  return order.payable_plan || [{sequence: 1, label: 'Compra', amount: str(D(order.total).toDecimalPlaces(2, 4)),
    due_date: order.payment_due_date || null, needs_review: !order.payment_due_date}];
}
async function details(c, order) {
  const payments = await c.list('purchase_payment', x => Number(x.purchase_id) === order.id);
  return Promise.all(schedule(order).map(async due => {
    const paid = sum(payments.filter(x => Number(x.due_sequence) === due.sequence).map(x => x.amount));
    const noncash=await require('./finance-agreements').adjustment(c,'purchase',order.id,due.sequence);const balance = D(due.amount).minus(paid).minus(noncash);
    return {...due, cash_paid:str(paid),noncash_settled:str(noncash), paid: str(paid.plus(noncash)), balance: str(balance), status: balance.isZero() ? 'pago' :
      due.due_date && due.due_date < today() ? 'vencido' : paid.plus(noncash).gt(0) ? 'parcial' : 'pendente'};
  }));
}
async function financial(c) {
  if (!c.can('estoque')) return {dues: [], cash: []};
  const orders = await c.list('purchase'), payments = await c.list('purchase_payment');
  const dues = [], cash = [];
  for (const order of orders) {
    if (!['rascunho', 'cancelado'].includes(order.status)) for (const due of await details(c, order)) {
      dues.push({...due, source_type: 'purchase', source_id: order.id,
        source_key: 'purchase:' + order.id + ':' + due.sequence, number: order.number,
        party_id: order.supplier_id, party_name: order.supplier_name, direction: 'pagar',
        title: 'Compra ' + order.number, href: '/compras/' + order.id});
    }
    for (const payment of payments.filter(x => Number(x.purchase_id) === order.id)) cash.push({...payment,
      number: order.number, party_name: order.supplier_name, direction: 'pagar', href: '/compras/' + order.id});
  }
  return {dues, cash};
}
async function route(c, r) {
  const match = r.path.match(/^\/compras\/(\d+)\/(pagamentos|vencimento)$/);
  if (!match) return;
  c.allow('estoque','financeiro'); must(r.method === 'POST', 'Método inválido.', null, 405);
  const b = r.body || {}; must(b.request_id, 'Atualize o formulário.', 'request_id'); reason(b);
  const order = await c.get('purchase', match[1]);
  must(!['rascunho', 'cancelado'].includes(order.status), 'Compra não está confirmada.', null, 409);
  c.revision(b, order.finance_revision || 0);
  if(match[2] === 'vencimento') {
    const dueDate=date(b.payment_due_date,'payment_due_date');
    await c.put('purchase',{...order,payment_due_date:dueDate,payable_plan:schedule(order).map(due=>({...due,due_date:dueDate,needs_review:false})),finance_revision:(order.finance_revision||0)+1},order.id);
    await c.audit('compra.vencimento','compra:'+order.id,{due_date:dueDate},b.reason);
    return c.saved('/compras/'+order.id);
  }
  const sequence = integer(b.due_sequence, 'due_sequence', 1, 120);
  const due = (await details(c, order)).find(x => x.sequence === sequence);
  must(due, 'Parcela inválida.', 'due_sequence');
  const paidDate = date(b.paid_date, 'paid_date'); must(paidDate <= today(), 'Pagamento não pode ser futuro.', 'paid_date');
  let amount = require('./quotes').money(b.amount, 'amount');
  if (b.reversal_id) {
    const original = await c.get('purchase_payment', b.reversal_id);
    must(Number(original.purchase_id) === order.id && Number(original.due_sequence) === sequence &&
      !original.reversal_id, 'Pagamento não pertence a esta parcela.', 'reversal_id');
    must(!(await c.list('purchase_payment', x => Number(x.reversal_id) === original.id)).length,
      'Pagamento já estornado.', 'reversal_id', 409);
    amount = str(D(original.amount).negated());
  } else must(D(amount).gt(0), 'Informe valor positivo.', 'amount');
  const paid = D(due.paid).plus(amount);
  must(paid.gte(0) && paid.lte(due.amount), 'Valor supera o saldo da parcela.', 'amount');
  await c.put('purchase_payment', {purchase_id: order.id, due_sequence: sequence, amount, paid_date: paidDate,
    reversal_id: b.reversal_id ? Number(b.reversal_id) : null, reference: String(b.reference || '').slice(0, 200),
    reason: b.reason, actor: c.user.name});
  await c.put('purchase', {...order, finance_revision: (order.finance_revision || 0) + 1}, order.id);
  await c.audit('compra.pagamento', 'compra:' + order.id, {amount, due_sequence: sequence}, b.reason);
  return c.saved('/compras/' + order.id);
}
module.exports = {schedule, details, financial, route};
