'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),http=require('node:http');
const {chromium}=require('playwright-core'),root=path.resolve(__dirname,'..');
(async()=>{
 const format=require('../scripts/ui_template.cjs')(JSON.parse(fs.readFileSync(path.join(root,'02_FLOW_ERP.json'))));
 const template=format.slice(10,format.lastIndexOf('</template>',format.indexOf('<script>'))),script=format.split('<script>')[1].split('</script>')[0].replace('export default','window.erpOptions =');
 const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"></head><body><div id="app"></div></body></html>')});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/snap/chromium/current/usr/lib/chromium-browser/chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port);
  await page.addScriptTag({path:require.resolve('vue/dist/vue.global.js')});await page.addScriptTag({content:script});
  await page.evaluate(template=>{erpOptions.mounted=function(){};erpOptions.watch={};erpOptions.template=template;window.erp=Vue.createApp(erpOptions).mount('#app');Object.assign(erp,{booting:false,sessionUser:{id:1,name:'Teste'},component:'asaas/receivables',page:{activeCompanyId:1,canManageTeam:true,companies:[{id:1,name:'Empresa sintética'}],connections:[],jobs:[],events:[],workerEnabled:true,note:'Primeira etapa; sem baixa automática.'},route:'/integracoes/asaas'});},template);
  await page.evaluate(()=>{Object.assign(erp.page,{canManageFinance:true,canConfigure:true,today:'2026-10-23',query:'',page:1,eligible:[{source_key:'sale:1:1',source_type:'sale',source_id:1,finance_revision:0,number:'VD-1',party_name:'Cliente sintético',balance:'100.00'}],charges:[],connections:[{id:1,revision:1,name:'Sandbox teste',environment:'sandbox',status:'verified',receivables_enabled:true}],bankAccounts:[{id:1,name:'Conta Sandbox'}],financeCategories:[{id:1,name:'Receita',direction:'receber'},{id:2,name:'Tarifa',direction:'pagar'}]});erp.prepareForms();});
  await page.getByRole('heading',{name:'Cobranças Pix e boleto · Sandbox'}).waitFor();
  assert.equal(await page.evaluate(()=>erp.forms.some(f=>f.key==='asaas-create-charge')),true);
  const payload=await page.evaluate(()=>{const f=erp.forms.find(f=>f.key==='asaas-create-charge');return f.transform({...f.model,source_key:'sale:1:1'});});assert.equal(payload.source_id,1);assert.equal(payload.due_sequence,1);assert.equal(payload.billing_type,'PIX');
  await page.evaluate(()=>{erp.component='asaas/charge';erp.page.charge={id:1,source_type:'sale',source_id:1,due_sequence:1,amount:'100.00',provider_net:'98.00',billing_type:'PIX',state:'issued',provider_status:'PENDING',payment_code:'SANDBOX-PIX-CODE',qr_image:null,invoice_url:'https://sandbox.asaas.com/i/test'};erp.prepareForms();});
  await page.getByRole('heading',{name:'Cobrança de homologação 1'}).waitFor();assert.equal(await page.locator('textarea[readonly]').inputValue(),'SANDBOX-PIX-CODE');assert(await page.getByRole('link',{name:'Abrir fatura no Asaas'}).isVisible());
  await page.evaluate(()=>{erp.page.charge.provider_status='CONFIRMED';});assert.equal(await page.locator('textarea[readonly]').count(),0);assert(await page.getByText('Pagamento confirmado; saldo ainda não disponível',{exact:false}).isVisible());
  await page.evaluate(()=>{Object.assign(erp.page,{canFinance:true,canDecide:true,currentUserId:3,operations:[],charge:{...erp.page.charge,payment_id:1,lifecycle_revision:0,refunded_total:'0',provider_refunds:[],state:'settled',provider_status:'RECEIVED'}});erp.prepareForms();});
  assert(await page.getByRole('heading',{name:'Cancelamentos e reembolsos'}).isVisible());
  assert.equal(await page.evaluate(()=>erp.forms.some(f=>f.key==='asaas-life-refund')),true);
  await page.evaluate(()=>{erp.page.operations=[{id:9,kind:'refund',amount:'30',disposition:'reopen',status:'awaiting_approval',requested_by:1,reason:'Devolução parcial solicitada'}];erp.prepareForms();});
  assert.equal(await page.evaluate(()=>erp.forms.some(f=>f.key==='asaas-life-aprovar-9')),true);
  await page.evaluate(()=>{erp.page.currentUserId=1;erp.prepareForms();});assert.equal(await page.evaluate(()=>erp.forms.some(f=>f.key==='asaas-life-aprovar-9')),false);
  await page.setViewportSize({width:390,height:844});assert(await page.getByRole('heading',{name:'Cobrança de homologação 1'}).isVisible());
  assert.deepEqual(errors,[]);console.log('Asaas ciclo completo Chromium: emissão, detalhe, confirmação, estorno, aprovação por outra pessoa, ocultação para solicitante e celular passaram. Provedor real não utilizado.');
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
