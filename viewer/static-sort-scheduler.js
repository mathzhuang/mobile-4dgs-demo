(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.StaticSortScheduler=api;})(globalThis,function(){
 'use strict';
 function same(a,b){return a&&b&&a.length===b.length&&a.every((v,i)=>v===b[i]);}
 function create(send){
  let sequence=0,inFlight=null,latest=null,lastAxis=null;
  const stats={sent:0,coalesced:0,reusedTranslation:0};
  function submit(message){
   const axis=message.viewDepthRow.slice(0,3);
   if(inFlight){latest={message,axis};stats.coalesced++;return;}
   if(same(axis,lastAxis)){stats.reusedTranslation++;return;}
   lastAxis=axis;inFlight=++sequence;stats.sent++;send({...message,staticViewRequestId:inFlight});
  }
  function complete(id){
   if(id!==inFlight)return false;
   inFlight=null;const queued=latest;latest=null;if(queued)submit(queued.message);return true;
  }
  return {submit,complete,reset(){sequence++;inFlight=null;latest=null;lastAxis=null;},snapshot(){return {...stats,inFlight,queued:Boolean(latest)};}};
 }
 return {create};
});
