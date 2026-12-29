// The gallery owns public downloads across iframe changes. Never put a job URL,
// credentials, an unversioned file, or a WebGL context in this cache.
window.GalleryModels = (() => {
    const recent = new Map(), pending = new Map();
    const limit = 32 * 1024 * 1024;
    let used = 0;

    function asset(scene, file) {
        const quick = file === 'quick';
        const count = quick ? scene.quick_count : scene.gaussian_count;
        const hash = quick ? scene.quick_sha256 : scene.packed_sha256 || scene.mobile_sha256;
        if (!scene.publicDemo || !scene.mobile || !/^[a-f0-9]{64}$/.test(hash) ||
            !Number.isInteger(count) || count < 1 || count > (quick ? 32768 : 420000) ||
            !window.demoScenes.some(s => s.id === scene.scene_id && s.type === 'photo')) {
            throw Error('无效展示模型');
        }
        const name = quick ? 'preview-v1.bin' : scene.packed_sha256 ? 'mobile-v1.bin' : 'mobile.splat';
        const url = new URL('./demo/scenes/'+scene.scene_id+'/'+name,location.href);
        url.searchParams.set('v',hash);
        return {key:url.href, hash, size:quick||scene.packed_sha256?48+17*count:32*count, quick};
    }

    async function diskEntry(key) {
        try {
            const cache=await window.caches.open('mobile-3dgs-gallery-v1');
            return {cache,response:await cache.match(key)};
        } catch { return {}; }
    }

    async function save(cache,key,bytes) {
        // Only public hash-versioned assets. Retain one version per URL.
        if(!cache)return;
        try {
            const pathname=new URL(key).pathname;
            for(const r of await cache.keys()) {
                if(r.url!==key && new URL(r.url).pathname===pathname)await cache.delete(r);
            }
            await cache.put(key,new Response(bytes,{headers:{
                'Content-Type':'application/octet-stream','Content-Length':String(bytes.byteLength)
            }}));
            const all=await cache.keys();
            for(const r of all.slice(0,Math.max(0,all.length-16)))await cache.delete(r);
        } catch { /* In-memory reuse still works in private mode or when full. */ }
    }

    async function download(spec, task) {
        const {key,size,hash,quick} = spec;
        const options = {redirect:'error',credentials:'omit',signal:task.controller.signal};
        const disk=await diskEntry(key);
        const stored=disk.response;
        for (let attempt=0; attempt<2; attempt++) {
            const local=!attempt && stored && Number(stored.headers.get('content-length'))===size;
            const response = local ? stored : await fetch(key,{...options,cache:attempt?'reload':'force-cache',
                priority:quick?'high':'auto'});
            if (response.status !== 200) throw Error('展示模型加载失败 HTTP '+response.status);
            const result = await StaticModelLoader.read(response,{
                expectedBytes:size, maxBytes:size,
                onProgress:p=>{task.progress=p;},
                fetchRange:(offset,revision)=>fetch(key,{...options,cache:'no-store',
                    headers:{Range:'bytes='+offset+'-', 'If-Range':revision}})
            });
            if (window.crypto?.subtle) {
                const digest = await crypto.subtle.digest('SHA-256',result.bytes);
                const hex = Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
                if (hex!==hash) continue;
            }
            if (task.controller.signal.aborted) throw Error('已切换场景');
            if(!local)void save(disk.cache,key,result.bytes);
            while (used+size > limit) {
                const oldest = recent.keys().next().value;
                used -= recent.get(oldest).bytes.length;
                recent.delete(oldest);
            }
            recent.set(key,result);
            used += size;
            return result;
        }
        throw Error('展示模型版本不一致，请刷新网页');
    }

    function request(scene,quick) {
        const spec = asset(scene,quick?'quick':'mobile');
        const key = spec.key;
        const hit = recent.get(key);
        if (hit) {
            recent.delete(key);
            recent.set(key,hit);
            return {promise:Promise.resolve(hit),cached:true};
        }
        // Rejoin the same transfer on returning to a scene. Keep no more
        // than two downloads alive even if the user scrolls rapidly.
        if (pending.has(key)) {
            const task = pending.get(key);
            pending.delete(key);
            pending.set(key,task);
            return task;
        }
        if (pending.size >= 2) {
            const oldest = pending.keys().next().value;
            pending.get(oldest).controller.abort();
            pending.delete(oldest);
        }
        const task = {controller:new AbortController()};
        pending.set(key,task);
        task.promise = download(spec,task).finally(()=>{
            if (pending.get(key)===task) pending.delete(key);
        });
        return task;
    }
    function unpack(bytes,logScale=false) {
        const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
        const count=(bytes.length-48)/17;
        if(!Number.isInteger(count) || count<1 || count>(logScale?420000:32768))throw Error('展示模型损坏');
        const out=new Uint8Array(count*32), floats=new Float32Array(out.buffer);
        for(let i=0;i<count;i++){
            const offset=48+17*i;
            for(let j=0;j<6;j++){
                const value=j<3?view.getUint16(offset+2*j,true):bytes[offset+3+j];
                const decoded=view.getFloat32(j*4,true)+value*view.getFloat32(24+j*4,true);
                floats[8*i+j]=logScale&&j>=3 ? 2**decoded : decoded;
            }
            out.set(bytes.subarray(offset+9,offset+17),32*i+24);
        }
        return out;
    }
    return {request,unpack,has:scene=>recent.has(asset(scene,'mobile').key)};
})();
