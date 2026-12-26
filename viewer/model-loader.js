(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.StaticModelLoader=api;})(globalThis,function(){
 'use strict';
 const time=()=>globalThis.performance.now();
 function length(value){const n=Number(value);return Number.isSafeInteger(n)&&n>0?n:null;}
 async function read(response,{expectedBytes=null,maxBytes=512*1024*1024,onProgress=()=>{},fetchRange=null,stallMs=30000}={}){
  const encoding=response.headers.get('content-encoding')||'identity';
  const expected=length(expectedBytes)||length(response.headers.get('x-uncompressed-length'))||(encoding==='identity'?length(response.headers.get('content-length')):null);
  if(expected>maxBytes)throw Error('Model byte budget exceeded');
  let data=new Uint8Array(expected||Math.min(1024*1024,maxBytes)),received=0,last=0,retries=0;
  // The gateway provides X-Model-Revision. Direct object storage uses a strong ETag.
  // Keep using the original validator type for every resumed range.
  const validator=response.headers.has('x-model-revision')?'x-model-revision':'etag';
  const tag=response.headers.get(validator);
  const revision=(validator==='x-model-revision'||(expected&&encoding==='identity'&&/^"[^"\s]+"$/.test(tag)))?tag:null;
  const started=time();let reader=response.body.getReader();
  async function next(){
   let timer;
   try{return await Promise.race([reader.read(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Model read stalled')),stallMs);})]);}
   finally{clearTimeout(timer);}
  }
  try{while(true){let step;
   try{step=await next();if(step.done&&expected&&received<expected)throw Error('Incomplete model payload');}
   catch(error){
    if(!fetchRange||!revision||retries>=3)throw error;
    retries++;onProgress({received,total:expected,retrying:true,retries,bytesPerSecond:received*1000/Math.max(1,time()-started)});
    await reader.cancel().catch(()=>{});reader.releaseLock();
    const resumed=await fetchRange(received,revision),range=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(resumed.headers.get('content-range')||'');
    if(resumed.status!==206||!range||Number(range[1])!==received||Number(range[2])!==Number(range[3])-1||(expected&&Number(range[3])!==expected)||resumed.headers.get(validator)!==revision||(resumed.headers.get('content-encoding')||'identity')!=='identity'){
     await resumed.body?.cancel().catch(()=>{});
     throw Error('Unsafe resume refused: authorization/source/range changed');
    }
    reader=resumed.body.getReader();continue;
   }
   const {done,value}=step;if(done)break;
   if(received+value.length>maxBytes)throw Error('Model byte budget exceeded');
   if(expected&&received+value.length>expected)throw Error('Decoded model exceeds declared byte length');
   if(received+value.length>data.length){const next=new Uint8Array(Math.min(maxBytes,Math.max(received+value.length,data.length*2)));next.set(data);data=next;}
   data.set(value,received);received+=value.length;const now=time();
   if(now-last>=100){onProgress({received,total:expected,bytesPerSecond:received*1000/Math.max(1,now-started),elapsedMs:now-started});last=now;}
  }}catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
  if(expected&&received!==expected)throw Error('Incomplete model payload');
  onProgress({received,total:expected||received,bytesPerSecond:received*1000/Math.max(1,time()-started),elapsedMs:time()-started,done:true});
  return {bytes:data.length===received?data:data.slice(0,received),info:{decodedBytes:received,encodedContentLength:length(response.headers.get('content-length')),encoding,bodyReadMs:time()-started,preallocated:Boolean(expected),resumeCount:retries}};
 }
 function label(p){
  const mb=p.received/1048576,speed=p.bytesPerSecond/1048576;
  if(p.retrying)return '连接中断，正在安全续传 · 已接收 '+mb.toFixed(1)+' MiB · 第 '+p.retries+' 次';
  const ratio=p.total?Math.min(100,p.received/p.total*100):null;
  const eta=p.total&&p.bytesPerSecond>0?Math.max(0,Math.ceil((p.total-p.received)/p.bytesPerSecond)):null;
  return '正在下载模型 · '+(ratio==null?mb.toFixed(1)+' MiB':ratio.toFixed(1)+'%')+' · '+speed.toFixed(2)+' MiB/s'+(eta==null?'':' · 预计 '+eta+' 秒');
 }
 return {read,label};
});
