'use strict';
const transient=new Set(['57P03','57P01','08006','08001','ECONNREFUSED','ECONNRESET','ETIMEDOUT','EAI_AGAIN']);
async function retry(task,{attempts=60,delay=5000,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),warn=console.warn}={}){
 for(let i=0;i<attempts;i++)try{return await task()}catch(e){if(!transient.has(e.code)||i===attempts-1)throw e;if(i===0)warn('ERP aguardando o PostgreSQL ficar disponível; nova tentativa automática.');await sleep(delay)}
}
module.exports={retry};
