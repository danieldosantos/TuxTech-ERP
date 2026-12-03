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
  await page.evaluate(()=>{erp.page={activeCompanyId:1,canQuote:true,canManageTeam:true,canManageStock:true,canReadProductionCosts:true,canDispatch:true};erp.route='/dashboard';});
  const groups=page.locator('.ff-sidebar details'),commercial=page.locator('.ff-sidebar details').filter({has:page.locator('summary').filter({hasText:'Comercial'})}),finance=page.locator('.ff-sidebar details').filter({has:page.locator('summary').filter({hasText:'Financeiro'})});
  assert.equal(await page.locator('.ff-sidebar details[open]').count(),1);
  await commercial.locator('summary').click();assert(await commercial.evaluate(el=>el.open));assert.equal(await page.locator('.ff-sidebar details[open]').count(),1);
  await finance.locator('summary').focus();await page.keyboard.press('Enter');assert(await finance.evaluate(el=>el.open));assert(!(await commercial.evaluate(el=>el.open)));
  await page.evaluate(()=>{erp.route='/orcamentos';});assert(await commercial.evaluate(el=>el.open));
  await commercial.locator('summary').click();assert(!(await commercial.evaluate(el=>el.open)));
  await page.setViewportSize({width:390,height:844});await page.evaluate(()=>{erp.sidebarOpen=true});await commercial.locator('summary').click();assert(await commercial.evaluate(el=>el.open));
  assert.deepEqual(errors,[]);console.log('Menu expansível: abertura única, teclado, seção atual, recolhimento e celular passaram no Chromium');
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
