// Reject responses whose user/company view changed while the request was pending.
// Server-side authorization remains mandatory for every request.
for(const method of ['response','waGet']){
 const original=app.methods[method];if(!original)continue;
 app.methods[method]=async function(...args){
  const user=this.sessionUser?.id,company=this.page?.activeCompanyId;
  const result=await original.apply(this,args);
  if(this.sessionUser?.id!==user||this.page?.activeCompanyId!==company){
   const error=Error('A empresa ou sessão mudou. Atualize a tela para continuar.');
   error.status=409;error.staleResponse=true;throw error;
  }
  return result;
 };
}
