// Only gateway requests receive studio/job credentials. Signed URLs stay in memory.
window.CosTransfer = (() => {
  function checked(raw, origin, path) {
    const url = new URL(raw);
    if (!/^https:\/\/[a-z0-9-]+-\d+\.cos\.[a-z0-9-]+\.myqcloud\.com$/.test(origin) ||
        url.origin !== origin || url.pathname !== '/reconstruction/'+path ||
        url.username || url.password || url.hash || !url.searchParams.get('q-signature'))
      throw Error('存储地址校验失败');
    return url.href;
  }
  async function upload(api, origin, key, kind, file, message) {
    const post = (path,fields) => fetch(api+'/api/transfers'+path, {
      method:'POST', body:new URLSearchParams(fields), redirect:'error',
      headers:{'X-Studio-Key':key}, cache:'no-store'
    });
    const prep = await post('',{kind,size:String(file.size)});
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
    return post('/commit',{ticket});
  }
  async function delivery(base,id,headers,origin,name) {
    const res=await fetch(base+'/delivery/'+name,{headers,redirect:'error',cache:'no-store'});
    if (!res.ok) throw Error('模型传输暂不可用，请稍后重试');
    const urls=await res.json();
    const path='out/'+id+'/';
    return {model_url:checked(urls.model_url,origin,path+name),
            camera_url:checked(urls.camera_url,origin,path+'camera.json'),headers:{}};
  }
  return {upload,delivery};
})();
