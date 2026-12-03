'use strict';
// Mutation methods are available only to the durable Sandbox receivables worker.
const BASES=Object.freeze({sandbox:'https://api-sandbox.asaas.com/v3',production:'https://api.asaas.com/v3'});
class AsaasError extends Error {
 constructor(code,httpStatus=null,retryable=false){super(code);this.code=code;this.httpStatus=httpStatus;this.retryable=retryable;}
}
function validateKey(environment,key){
 if(!BASES[environment]||typeof key!=='string'||key.length<30||key.length>2048||!key.startsWith(environment==='sandbox'?'$aact_hmlg_':'$aact_prod_')||/\s/.test(key))throw new AsaasError('INVALID_KEY');
 return key;
}
async function request(environment,key,resource,{fetchImpl=globalThis.fetch,timeoutMs=15000,method='GET',body}={}){
 validateKey(environment,key);
 if(!/^\/(?:myAccount\/commercialInfo\/|customers(?:\?[^#]*)?|payments(?:\?[^#]*|\/pay_[A-Za-z0-9_]+(?:\/(?:pixQrCode|identificationField|refund))?)?)$/.test(resource))throw new AsaasError('INVALID_RESOURCE');
 const mutation=method!=='GET',allowed=method==='POST'&&(['/customers','/payments'].includes(resource)||/^\/payments\/pay_[A-Za-z0-9_]+\/refund$/.test(resource))||method==='DELETE'&&/^\/payments\/pay_[A-Za-z0-9_]+$/.test(resource);
 if(!['GET','POST','DELETE'].includes(method)||mutation&&(environment!=='sandbox'||!allowed))throw new AsaasError('MUTATION_DISABLED');
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
 try{
  const response=await fetchImpl(BASES[environment]+resource,{
   method,redirect:'error',signal:controller.signal,
   ...(body?{body:JSON.stringify(body)}:{}),
   headers:{accept:'application/json','Content-Type':'application/json','User-Agent':'TuxTech-ERP/Asaas-Receivables',access_token:key}
  });
  if(!response.ok){await response.body?.cancel();throw new AsaasError(response.status===401||response.status===403?'AUTH_REJECTED':response.status===429?'RATE_LIMITED':response.status===400||response.status===422?'REQUEST_REJECTED':'PROVIDER_ERROR',response.status,response.status===429||response.status>=500);}
  // A bounded stream protects the process even if a proxy returns unexpected data.
  const reader=response.body?.getReader();if(!reader)throw new AsaasError('INVALID_RESPONSE');
  const chunks=[];let size=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>262144){await reader.cancel();throw new AsaasError('RESPONSE_TOO_LARGE');}chunks.push(Buffer.from(value));}}finally{reader.releaseLock();}
  let data;try{data=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new AsaasError('INVALID_RESPONSE');}
  if(!data||typeof data!=='object'||Array.isArray(data))throw new AsaasError('INVALID_RESPONSE');
  return data;
 }catch(e){if(e instanceof AsaasError)throw e;throw new AsaasError('NETWORK_UNAVAILABLE',null,true);}finally{clearTimeout(timer);}
}
async function commercialInfo(environment,key,options={}){
 const data=await request(environment,key,'/myAccount/commercialInfo/',options);
 if(typeof data.cpfCnpj!=='string'||!/^([0-9]{11}|[0-9]{14})$/.test(data.cpfCnpj.replace(/\D/g,'')))throw new AsaasError('INVALID_RESPONSE');
 return {document:data.cpfCnpj.replace(/\D/g,''),name:String(data.companyName||data.name||'Conta Asaas').slice(0,160)};
}
module.exports={BASES,AsaasError,validateKey,commercialInfo,request};
