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
  await page.evaluate(template=>{erpOptions.mounted=function(){};erpOptions.watch={};erpOptions.template=template;window.erp=Vue.createApp(erpOptions).mount('#app');Object.assign(erp,{booting:false,sessionUser:{id:1,name:'Teste'},component:'asaas/settings',page:{activeCompanyId:1,canManageTeam:true,companies:[{id:1,name:'Empresa sintética'}],connections:[],jobs:[],events:[],workerEnabled:true,note:'Primeira etapa; sem baixa automática.'},route:'/integracoes/asaas'});},template);
  await page.getByRole('heading',{name:'Conexão financeira por empresa'}).waitFor();
  await page.getByRole('button',{name:'Gerar token do webhook'}).click();assert.match(await page.locator('#asaas-webhook-token').inputValue(),/^[A-Za-z0-9_-]{43}$/);assert.equal(await page.locator('#asaas-webhook-token').getAttribute('type'),'password');
  await page.getByRole('button',{name:'Limpar formulário'}).click();assert.equal(await page.locator('#asaas-webhook-token').inputValue(),'');
  await page.evaluate(()=>{erp.page.connections=[{id:1,revision:1,name:'Conta sintética',environment:'sandbox',status:'verified',account_name:'Titular sintético',webhook_url:'https://example.invalid/tuxtech/webhooks/asaas/synthetic'}];erp.page.jobs=[{id:1,kind:'verify_account',status:'done',attempts:1,result_code:'Titular conferido'}];erp.page.events=[{id:1,event_type:'PAYMENT_RECEIVED',status:'received_for_review',received_at:'2026-10-23'}];});
  assert(await page.getByText('Recebido para revisão',{exact:false}).isVisible());assert(await page.getByRole('button',{name:'Conferir titular'}).isVisible());
  await page.setViewportSize({width:390,height:844});assert(await page.getByRole('heading',{name:'Conexão financeira por empresa'}).isVisible());
  await page.evaluate(()=>{erp.asaasForm.api_key='synthetic';erp.asaasForm.webhook_token='synthetic';erp.clearPrivateView();});assert.equal(await page.evaluate(()=>erp.asaasForm.api_key+erp.asaasForm.webhook_token),'');
  assert.deepEqual(errors,[]);console.log('Asaas Chromium: tela vazia/preenchida, token protegido, limpeza de segredos e viewport móvel passaram. Provedor real não utilizado.');
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
