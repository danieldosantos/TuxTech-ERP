'use strict';
// Runs only in the restored, internal-network helper; never starts HTTP or workers.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{const root='/data/tuxtech-v11',key=process.env.TUXTECH_SESSION_SECRET||fs.readFileSync(path.join(root,'session-secret'),'utf8').trim(),{Engine}=require(path.join(root,'core'));let external=0;
 const engine=new Engine({key,mailSink(){external++;throw Error('External transport forbidden')},assistantTransport(){external++;throw Error('External transport forbidden')}}),pool=engine.pool;const report={external_calls:0,application_started:false,authentication:'internal technical session; HTTP login not tested',routes:[],human_acceptance:'pending'};
 try{globalThis.fetch=()=>{external++;throw Error('HTTP transport forbidden during recovery probe')};const manifest=require(path.join(root,'release-manifest')).manifest(root),version=require(path.join(root,'release.json')).version;
 const installed=(await pool.query('SELECT version,manifest_hash FROM tx11_runtime_releases WHERE manifest_hash=$1',[manifest.hash])).rows[0];assert(installed&&installed.version===version,'Version or migration manifest mismatch');report.version=version;report.manifest_hash=manifest.hash;report.migrations=manifest.migrations;
 report.latest_record=(await pool.query('SELECT max(greatest(created_at,updated_at)) latest FROM tx11_records')).rows[0].latest;
 const user=(await pool.query("SELECT u.*,m.company_id probe_company FROM tx11_users u JOIN tx11_memberships m ON m.user_id=u.id AND m.active WHERE u.verified_at IS NOT NULL AND m.roles ? 'administrador' ORDER BY u.id,m.company_id LIMIT 1")).rows[0];assert(user,'A verified administrator is required for route checks');user.active_company_id=Number(user.probe_company);
 const latestBefore=report.latest_record;
 for(const route of ['/os','/compras','/estoque','/relatorios/financeiro','/financeiro/gestao','/operacao/saude']){const result=await engine.run({method:'GET',path:route,query:{},body:{},headers:{},session:{user,csrf:'isolated-recovery-probe'}});assert(result.data);report.routes.push({route,ok:true});}
 assert.equal(String((await pool.query('SELECT max(greatest(created_at,updated_at)) latest FROM tx11_records')).rows[0].latest),String(latestBefore),'Probe changed application records');
 report.company_id=Number(user.active_company_id);report.e02_checks={ledger_balance:(await pool.query('SELECT coalesce(sum(amount),0)::text value FROM tx11_bank_entries WHERE company_id=$1',[user.active_company_id])).rows[0].value,dues:(await pool.query("SELECT direction,coalesce(sum(balance),0)::text balance FROM tx11_finance_dues WHERE company_id=$1 GROUP BY direction",[user.active_company_id])).rows};
 report.external_calls=external;assert.equal(external,0);console.log(JSON.stringify(report));
 }finally{await pool.end()}
})().catch(()=>{console.error('E03_PROBE_FAILED: verificar versão, migrações, administrador e rotas na cópia isolada.');process.exitCode=1;});
