'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function manifest(root=__dirname){const files=[];function walk(dir){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);if(entry.isDirectory())walk(file);else if(entry.isFile())files.push(file);}}walk(root);const lines=files.map(file=>[path.relative(root,file).split(path.sep).join('/'),sha(fs.readFileSync(file))]).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);return {hash:sha(lines.map(([file,digest])=>file+':'+digest).join('\n')),files:lines.length,migrations:lines.filter(([file])=>file.startsWith('sql/')&&file.endsWith('.sql')).length};}
module.exports={manifest};
