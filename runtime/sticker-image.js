'use strict';
const sharp=require('sharp');
async function normalize(input){
 const options={animated:true,limitInputPixels:25000000};let image=sharp(input,options);const meta=await image.metadata();
 if((meta.pages||1)===1){
  const {data,info}=await image.ensureAlpha().raw().toBuffer({resolveWithObject:true});let left=info.width,top=info.height,right=-1,bottom=-1;
  for(let y=0;y<info.height;y++)for(let x=0;x<info.width;x++)if(data[(y*info.width+x)*info.channels+info.channels-1]>8){left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y)}
  if(right>=left&&bottom>=top)image=sharp(input,options).extract({left,top,width:right-left+1,height:bottom-top+1});
 }
 return image.resize(512,512,{fit:'contain',background:{r:0,g:0,b:0,alpha:0},withoutEnlargement:false}).webp({quality:80}).toBuffer();
}
module.exports={normalize};
