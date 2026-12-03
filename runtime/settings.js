'use strict';
const fs=require('node:fs'),crypto=require('node:crypto'),bcrypt=require('bcryptjs');
const secretFile='/data/tuxtech-v11/session-secret';
let secret=process.env.TUXTECH_SESSION_SECRET;if(!secret){if(fs.existsSync(secretFile))secret=fs.readFileSync(secretFile,'utf8').trim();else{secret=crypto.randomBytes(48).toString('base64url');fs.mkdirSync('/data/tuxtech-v11',{recursive:true});fs.writeFileSync(secretFile,secret,{mode:0o600})}}process.env.TUXTECH_SESSION_SECRET=secret;
let editorHash=process.env.TUXTECH_EDITOR_PASSWORD_HASH;if(!editorHash){const pwd=process.env.TUXTECH_EDITOR_PASSWORD;if(!pwd||pwd.length<12)throw Error('Defina TUXTECH_EDITOR_PASSWORD com pelo menos 12 caracteres no Portainer.');editorHash=bcrypt.hashSync(pwd,12)}
require('./production-guard').validate(process.env);
const engine=require('./http').create();
module.exports={flowFile:'/data/flows.json',uiPort:1880,httpAdminRoot:'/admin',httpNodeRoot:'/',credentialSecret:process.env.NODE_RED_CREDENTIAL_SECRET||secret,adminAuth:{type:'credentials',users:[{username:process.env.TUXTECH_EDITOR_USER||'admin',password:editorHash,permissions:'*'}]},httpNodeMiddleware:engine.middleware,functionGlobalContext:{tuxtech:engine},functionExternalModules:false,exportGlobalContextKeys:false,apiMaxLength:'32mb',logging:{console:{level:'info',metrics:false,audit:false}}};
