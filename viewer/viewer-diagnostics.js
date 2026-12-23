(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root.document && new URLSearchParams(root.location.search).get('diagnostics') === '1') {
    root.MobileViewerDiagnostics = api.create(root);
  }
})(globalThis, function() {
  'use strict';
  function redact(value, secrets = []) {
    let s = String(value ?? '').slice(0, 4000);
    for (let i = 0; i < 3; i++) { try { const d = decodeURIComponent(s); if (d === s) break; s = d; } catch { break; } }
    for (const secret of secrets) if (secret) s = s.split(secret).join('[redacted]');
    return s.replace(/https?:\/\/[^\s<>"']+/gi, raw => {
      try { const u = new URL(raw); return u.origin + u.pathname; } catch { return '[URL redacted]'; }
    }).replace(/\b(token|authorization|password|secret)\s*[=:]\s*[^\s&,;]+/gi, '$1=[redacted]').slice(0, 1000);
  }
  function fps(samples, interacting) {
    const a = samples.filter(x => x.interacting === interacting);
    const ms = a.reduce((sum, x) => sum + x.dt, 0);
    return {fps: ms > 0 ? a.length * 1000 / ms : null, frames: a.length, observedMs: ms};
  }
  function create(w) {
    const now = () => w.performance.now();
    const secrets = [];
    const params = new URLSearchParams(w.location.search);
    for (const raw of [w.location.href, ...params.values()]) {
      try { const u = new URL(raw, w.location.origin); const t = u.searchParams.get('token'); if (t) secrets.push(t); } catch {}
    }
    const state = {schemaVersion:1, mode:'opt-in diagnostics',
      environment:{userAgent:w.navigator.userAgent, platform:w.navigator.platform,
        secureContext:w.isSecureContext, devicePixelRatio:w.devicePixelRatio,
        memory:'unavailable; JavaScript heap is not device RAM'},
      capability:{webgl2:null}, model:{}, timings:{}, errors:[], context:{lost:0,restored:0},
      measurementNotes:['FPS is submitted draw cadence, not GPU execution time',
        'Upload handler time is CPU command submission, not completed GPU transfer',
        'First visible proxy uses one 8x8 centre readback and next RAF; black sample may be valid',
        'Instrumentation is opt-in; first readback and periodic getError have overhead']};
    let first = null, last = null, interactingUntil = -1, lastCheck = -Infinity;
    let uploadMs = 0, uploadCalls = 0, samples = [];
    const problem = (category, value) => {
      state.errors.push({atMs:now(),category,message:redact(value,secrets)});
      if (state.errors.length > 32) state.errors.shift();
    };
    const interact = e => {
      if (e.target?.closest?.('#viewer-diagnostics')) return;
      if (e.type === 'pointermove' && !e.buttons) return;
      interactingUntil = now()+500;
    };
    for (const name of ['pointerdown','pointermove','touchstart','touchmove','wheel','keydown'])
      w.document.addEventListener(name, interact, {passive:true,capture:true});
    w.document.addEventListener('visibilitychange', () => {last=null;});
    w.addEventListener('error', e => problem('window-error',e.message));
    w.addEventListener('unhandledrejection', e => problem('unhandledrejection',e.reason?.message ?? 'unavailable'));
    if (w.navigator.userAgentData?.getHighEntropyValues) {
      w.navigator.userAgentData.getHighEntropyValues(['platformVersion','model','fullVersionList'])
        .then(x=>state.environment.userAgentData=x).catch(()=>state.environment.userAgentData='unavailable');
    }
    const snapshot = () => {
      const recent = samples.filter(x=>now()-x.at<=10000);
      return JSON.parse(JSON.stringify({...state, model:{...state.model},
        visibility:w.document.visibilityState,
        timings:{...state.timings,uploadHandlerCpuMs:uploadMs,uploadHandlerCalls:uploadCalls},
        fps:{windowMs:10000,warmupExcludedMs:3000,stable:fps(recent,false),interaction:fps(recent,true)}}));
    };
    const api = {
      active:true, snapshot,
      modelStart() {state.timings.modelFetchStartMs=now();},
      response(r) {state.timings.modelTtfbMs=now()-state.timings.modelFetchStartMs;state.model.contentEncoding=r.headers.get('content-encoding')||'identity';},
      transfer(info) {state.timings.transfer=info;},
      cache(info) {state.model.privateCache={...state.model.privateCache,...info};},
      sorted(ms) {state.timings.lastExactSortMs=ms;state.timings.exactSortCount=(state.timings.exactSortCount||0)+1;},
      downloaded(bytes, url) {
        state.model.fileBytes=bytes;state.timings.modelAssembledMs=now();
        state.timings.modelFetchToAssemblyMs=now()-state.timings.modelFetchStartMs;
        const entry=w.performance.getEntriesByName(url).at(-1);
        state.timings.resourceFetchMs=entry ? entry.responseEnd-entry.startTime : null;
        state.timings.resourceTimingAvailable=Boolean(entry);
        if(entry)state.timings.network={ttfbMs:entry.responseStart-entry.requestStart,encodedBodyBytes:entry.encodedBodySize,decodedBodyBytes:entry.decodedBodySize,transferBytes:entry.transferSize,bodyMs:entry.responseEnd-entry.responseStart};
      },
      decoded(info) {state.timings.plyDecodeWorkerMs=info.elapsedMs;state.model.gaussians=info.count;},
      upload(ms) {uploadMs+=ms;uploadCalls++;},
      problem,
      attach(gl,canvas) {
        state.capability.webgl2=Boolean(gl); if (!gl) return;
        for (const key of ['MAX_TEXTURE_SIZE','MAX_RENDERBUFFER_SIZE','MAX_TEXTURE_IMAGE_UNITS'])
          state.capability[key]=gl.getParameter(gl[key]);
        const ext=gl.getExtension('WEBGL_debug_renderer_info');
        state.capability.renderer=ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unavailable';
        state.capability.vendor=ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : 'unavailable';
        state.capability.version=gl.getParameter(gl.VERSION);
        canvas.addEventListener('webglcontextlost',()=>{state.context.lost++;last=null;problem('contextlost','WebGL context lost; refresh to reinitialize model');});
        canvas.addEventListener('webglcontextrestored',()=>{state.context.restored++;last=null;});
      },
      draw(gl,at,drawCount,count) {
        state.model.gaussians=count;state.model.drawCount=drawCount;
        state.model.drawingBuffer=[gl.drawingBufferWidth,gl.drawingBufferHeight];
        if (first===null) {
          first=now();state.timings.navigationToFirstDrawMs=first;
          const pixels=new Uint8Array(8*8*4);
          gl.readPixels(Math.max(0,(gl.drawingBufferWidth>>1)-4),Math.max(0,(gl.drawingBufferHeight>>1)-4),8,8,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
          const nonblack=pixels.some((v,i)=>i%4!==3&&v!==0);
          state.timings.firstCentreNonblackSampleMs=nonblack ? now() : null;
          w.requestAnimationFrame(()=>{state.timings.firstFrameVisibleProxyMs=nonblack ? now() : null;});
        }
        if (at-lastCheck>1000) {
          const code=gl.getError();state.lastWebglError=code;
          if(code!==gl.NO_ERROR) problem('webgl-error',String(code));lastCheck=at;
        }
        if(w.document.visibilityState==='visible'&&last!==null&&at-last>0&&at-last<5000&&now()-first>3000) {
          samples.push({at,dt:at-last,interacting:at<interactingUntil});
          if(samples.length>3600)samples.splice(0,samples.length-3600);
        }
        last=at;
      }
    };
    const mount = () => {
      const panel=w.document.createElement('details');panel.id='viewer-diagnostics';
      panel.style.cssText='position:fixed;right:8px;top:8px;z-index:10000;background:#101817ed;color:#fff;padding:8px;max-width:85vw;max-height:65vh;overflow:auto;font:11px monospace;text-shadow:none';
      const title=w.document.createElement('summary');title.textContent='测试诊断（默认关闭）';panel.append(title);
      const button=w.document.createElement('button');button.textContent='导出无 Token 的 JSON';panel.append(button);
      const pre=w.document.createElement('pre');pre.style.whiteSpace='pre-wrap';panel.append(pre);
      button.onclick=()=>{const blob=new Blob([JSON.stringify(snapshot(),null,2)],{type:'application/json'});const u=URL.createObjectURL(blob);const a=w.document.createElement('a');a.href=u;a.download='viewer-diagnostics.json';a.click();w.setTimeout(()=>URL.revokeObjectURL(u),1000);};
      w.document.body.append(panel);
      w.setInterval(()=>{if(panel.open)pre.textContent=JSON.stringify(snapshot(),null,2);},1000);
    };
    if(w.document.readyState==='loading')w.document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
    return api;
  }
  return {redact,fps,create};
});
