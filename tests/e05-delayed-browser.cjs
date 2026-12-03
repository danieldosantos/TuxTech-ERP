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
  await page.evaluate(template=>{erpOptions.mounted=function(){};erpOptions.watch={};erpOptions.template=template;window.erp=Vue.createApp(erpOptions).mount('#app');Object.assign(erp,{booting:false,sessionUser:{id:1,name:'E05'},component:'dashboard',page:{activeCompanyId:1,companies:[{id:1,name:'Empresa A'}]},route:'/dashboard'});},template);
  const cases=[];
  for(const change of ['company','user','logout']){
   await page.evaluate(()=>{Object.assign(erp,{busy:false,sessionUser:{id:1,name:'E05'},page:{activeCompanyId:1,companies:[{id:1,name:'Empresa A'}]},component:'dashboard'});window.fetch=async url=>{if(String(url).includes('/estoque'))return new Promise(resolve=>{window.releaseOld=()=>resolve(new Response(JSON.stringify({component:'inventory/index',props:{activeCompanyId:1,records:[{name:'DADO-PRIVADO-A'}]}}),{status:200,headers:{'Content-Type':'application/json'}}))});return new Response(JSON.stringify({csrf:'e05'}),{status:200,headers:{'Content-Type':'application/json'}})};window.pendingVisit=erp.visit('/estoque',true);});
   await page.waitForFunction(()=>typeof window.releaseOld==='function');
   await page.evaluate(change=>{if(change==='company')erp.page={activeCompanyId:2,companies:[{id:2,name:'Empresa B'}]};if(change==='user')erp.sessionUser={id:2,name:'Outro usuário'};if(change==='logout'){erp.sessionUser=null;erp.page={};}erp.component='dashboard';window.releaseOld();},change);
   const result=await page.evaluate(async()=>{await window.pendingVisit;return {company:erp.page.activeCompanyId||null,user:erp.sessionUser?.id||null,component:erp.component,leaked:JSON.stringify(erp.page).includes('DADO-PRIVADO-A'),notice:erp.notice};});
   assert.equal(result.leaked,false);assert.equal(result.component,'dashboard');if(change==='company')assert.equal(result.company,2);if(change==='user')assert.equal(result.user,2);if(change==='logout')assert.equal(result.user,null);assert(result.notice.includes('mudou'));cases.push({change,passed:true,...result});
   await page.evaluate(()=>{delete window.releaseOld});
  }
  assert.deepEqual(errors,[]);fs.writeFileSync(path.join(root,'artifacts/E05_BROWSER.json'),JSON.stringify({kind:'Chromium + Vue/template reais; transporte HTTP simulado com resposta controladamente atrasada',at:new Date().toISOString(),cases,errors,passed:true},null,2)+'\n');console.log('E05 navegador: 3 respostas atrasadas descartadas (empresa, usuário, saída)');
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
