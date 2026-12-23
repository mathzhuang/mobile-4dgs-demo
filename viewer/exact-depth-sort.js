(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.ExactDepthSort=api;})(globalThis,function(){
'use strict';
// G2 precision profile: exact IEEE-754 Float64 ordering, no quantization.
function create(){
 let low=new Uint32Array(0),high=new Uint32Array(0),work=new Uint32Array(0),seed=new Uint32Array(0);
 const counts=new Uint32Array(65536),little=new Uint8Array(new Uint32Array([1]).buffer)[0]===1;
 function sort(depth,ids,out){
  if(Object.prototype.toString.call(depth)!=='[object Float64Array]'||out.length<ids.length)throw Error('Float64 keys and complete output required');
  const n=ids.length;if(low.length<depth.length){low=new Uint32Array(depth.length);high=new Uint32Array(depth.length);}
  if(work.length<n){work=new Uint32Array(n);seed=new Uint32Array(n);}
  const bits=new Uint32Array(depth.buffer,depth.byteOffset,depth.length*2);let ascending=true;
  for(let i=0;i<n;i++){
   const id=ids[i],v=depth[id];if(Number.isNaN(v))throw Error('NaN depth');
   const l=bits[id*2+(little?0:1)],h=bits[id*2+(little?1:0)];
   if(v===0){low[id]=0;high[id]=0x80000000;}
   else if(h>>>31){low[id]=~l;high[id]=~h;}else{low[id]=l;high[id]=h^0x80000000;}
   if(i&&id<ids[i-1])ascending=false;
  }
  let input=ids;if(!ascending){seed.set(ids);seed.subarray(0,n).sort();input=seed;}
  for(let pass=0;pass<4;pass++){
   const keys=pass<2?low:high,shift=(pass&1)*16,output=pass%2===0?work:out;
   counts.fill(0);for(let i=0;i<n;i++)counts[(keys[input[i]]>>>shift)&65535]++;
   let offset=0;for(let bucket=0;bucket<65536;bucket++){const size=counts[bucket];counts[bucket]=offset;offset+=size;}
   for(let i=0;i<n;i++){const id=input[i];output[counts[(keys[id]>>>shift)&65535]++]=id;}
   input=output;
  }
  return out;
 }
 return {sort};
}
return {create};
});
