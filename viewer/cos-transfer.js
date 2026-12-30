// Only gateway requests receive studio/job credentials. Signed URLs stay in memory.
window.CosTransfer = (() => {
  const bucket = /^https:\/\/[a-z0-9-]+-\d+\.cos\.[a-z0-9-]+\.myqcloud\.com$/;
  let route = '';
  function connect(api, hash = '') {
    if (!bucket.test(api)) return true;
    const params = new URLSearchParams(hash.slice(1));
    const next = params.get('route');
    const storageKey = 'studio-route:'+api;
    try {
      if (next && /^[a-zA-Z0-9_-]{40,1024}$/.test(next) && params.has('join')) {
        const query = atob(next.replace(/-/g,'+').replace(/_/g,'/'));
        if (/^[a-zA-Z0-9%&=;_-]+$/.test(query) && new URLSearchParams(query).has('q-signature'))
          sessionStorage.setItem(storageKey,query);
      }
      route = sessionStorage.getItem(storageKey) || '';
    } catch { route = ''; }
    return !!route;
  }
  // The invitation grants GET on one fixed COS object. Never use the URL
  // fragment as a destination for a file or a team/job credential.
  async function gateway(url, options) {
    if (!url.startsWith('https://')) return fetch(url, options);
    const {origin,pathname} = new URL(url);
    if (!bucket.test(origin)) return fetch(url, options);
    if (!route && !connect(origin)) throw Error('请使用团队二维码打开网页');
    const res = await fetch(origin+'/reconstruction/out/pages-8d5a00fd0d4d43a789ad89dbb5db7642/gateway.json?'+route, {
      credentials:'omit', redirect:'error', referrerPolicy:'no-referrer',
      cache:'no-store', signal:AbortSignal.timeout(8000)
    });
    if (!res.ok) throw Error('团队邀请已过期，请使用新二维码');
    const record = await res.json();
    if (!/^https:\/\/[a-z0-9-]+(?:\.app)?\.lhr\.life$/.test(record.origin) ||
        !Number.isInteger(record.ts) || Math.abs(Date.now()/1000-record.ts)>300)
      throw Error('重建服务入口暂不可用');
    return fetch(record.origin+pathname,options);
  }
  // A tunnel can drop an idle socket. Retry only read-only gateway requests.
  async function readGateway(url, headers = {}, timeout = 60000) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await gateway(url, {headers, redirect:'error', cache:'no-store',
          signal:AbortSignal.timeout(timeout)});
        if (attempt === 2 || ![502,503,504].includes(res.status)) return res;
        await res.body?.cancel();
      } catch (error) {
        if (attempt === 2 || !['TypeError','TimeoutError'].includes(error.name)) throw error;
      }
      await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
  function checked(raw, origin, path) {
    const url = new URL(raw);
    if (!/^https:\/\/[a-z0-9-]+-\d+\.cos\.[a-z0-9-]+\.myqcloud\.com$/.test(origin) ||
        url.origin !== origin || url.pathname !== '/reconstruction/'+path ||
        url.username || url.password || url.hash || !url.searchParams.get('q-signature'))
      throw Error('存储地址校验失败');
    return url.href;
  }
  async function upload(api, origin, key, kind, file, message) {
    const post = (path,fields) => gateway(api+'/api/transfers'+path, {
      method:'POST', body:new URLSearchParams(fields), redirect:'error',
      headers:{'X-Studio-Key':key}, cache:'no-store', signal:AbortSignal.timeout(path ? 150000 : 15000)
    });
    // A lost reservation expires without a job. Never repeat a commit automatically.
    let prep;
    for (let attempt=0;attempt<2;attempt++) {
      try {
        prep = await post('',{kind,size:String(file.size)});
        break;
      } catch (error) {
        if (!['TypeError','TimeoutError'].includes(error.name)) throw error;
        if (attempt) throw Error('暂时连不上重建服务，文件尚未上传。请稍后再试或切换网络。');
        message('重建服务连接中断，正在重新申请上传凭证…');
        await new Promise(resolve => setTimeout(resolve,1000));
      }
    }
    if (!prep.ok) return prep;
    const {ticket,url} = await prep.json();
    if (!/^[0-9a-f]{48}$/.test(ticket)) throw Error('无效上传凭证');
    const target=checked(url,origin,'in/'+ticket);
    message('正在直传到云存储 · '+(file.size/1048576).toFixed(1)+' MB');
    let put;
    for (let attempt=0;attempt<2;attempt++) {
      try {
        put=await fetch(target,{method:'PUT',headers:{'Content-Type':'application/octet-stream'},
          body:file,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(240000)});
      } catch {
        if (attempt) throw Error('云存储连接中断，请检查网络后重新上传');
      }
      if (put && put.status<500) break;
      message('连接不稳定，正在重试上传…');
    }
    if (!put?.ok) throw Error('云存储上传失败，请重新选择文件或稍后再试');
    message('上传完成，重建服务正在校验文件…');
    try {
      return await post('/commit',{ticket});
    } catch (error) {
      if (!['TypeError','TimeoutError'].includes(error.name)) throw error;
      throw Error('文件已上传，但未收到任务确认。请勿连续提交，请先检查网络。');
    }
  }
  async function delivery(base,id,headers,origin,name) {
    const res=await readGateway(base+'/delivery/'+name,headers);
    if (!res.ok) throw Error('模型传输暂不可用，请稍后重试');
    const urls=await res.json();
    const path='out/'+id+'/';
    return {model_url:checked(urls.model_url,origin,path+name),
            camera_url:checked(urls.camera_url,origin,path+'camera.json'),headers:{}};
  }
  return {upload,delivery,readGateway,connect,gateway,rotating:api=>bucket.test(api)};
})();
