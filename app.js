'use strict';
const $ = id => document.getElementById(id);
const hosted = document.documentElement.hasAttribute('data-gallery');
const api = document.documentElement.dataset.api || '';
const galleryOnly = hosted && !api;
const needsInvite = api && !window.CosTransfer.connect(api,location.hash);
let directUpload = false;
if (api) {
  // A team invite uses a fragment so the secret is absent from HTTP URLs.
  const invite = new URLSearchParams(location.hash.slice(1)).get('join');
  if (invite !== null) history.replaceState(null, '', location.pathname + location.search);
  let key = '';
  try { key = sessionStorage.getItem('studio-key:'+api) || ''; } catch {}
  if (invite && /^[A-Za-z0-9_-]{16,128}$/.test(invite)) {
    key = invite;
    directUpload = true;
    try { sessionStorage.setItem('studio-key:'+api,key); } catch {}
  }
  $('studio-key').value = key;
  $('key-field').hidden = !!key;
}
const stages = {
  static_video: {validating:'校验环拍视频', preprocessing:'筛选清晰关键帧', geometry:'匹配特征与估计相机位姿',
    initialization:'多视角深度融合', training:'优化静态高斯点', exporting:'导出 3DGS', verifying:'验证模型和相机'},
  static: {validating:'校验照片', preprocessing:'读取图片与焦距', inference:'单图重建',
    exporting:'导出 3DGS', verifying:'验证模型和相机'},
  video: {validating:'校验视频', preprocessing:'提取视频帧', geometry:'估计相机与场景几何',
    initialization:'生成高斯初始化', training:'优化 4DGS 场景', exporting:'编码模型', verifying:'验证结果'},
};
const states = {queued:'排队中', running:'处理中', ready:'重建完成', failed:'重建失败', cancelled:'已取消'};
let running = false;
let kind = 'static', service = {}, busy = false, photoURL, job, timer;
if (!galleryOnly) {
  try { job = JSON.parse(sessionStorage.getItem('m4dgs-job')); if ((job?.origin || '') !== api) job = null; } catch {}
}
function message(text, type = '') {
  $('message').textContent = text;
  $('message').className = 'message ' + type;
}
function update() {
  const local = service.mode === 'gallery';
  $('create').hidden = local || (!api && !service.mode);
  document.querySelector('.upload-section').hidden = local;
  const online = Object.values(service.capabilities || {}).some(c => c.ready);
  document.querySelector('.live-dot').classList.toggle('ready', local || !!online);
  if (local) {
    $('backend-status').textContent = galleryOnly ? '在线浏览' : '本地浏览';
    return;
  }
  const image = kind === 'static';
  const ready = service.capabilities?.[kind]?.ready;
  const orbit = kind === 'static_video';
  const demo = kind === 'video' && service.mode === 'demo';
  const limits = service.capabilities?.[kind];
  document.querySelector('.drop-note').textContent = image ? 'JPG、PNG · 20 MB 以内' :
    'MP4、MOV、WebM · 最长 ' + (limits?.max_seconds ?? 10) + ' 秒 · ' +
    Math.floor((limits?.max_bytes ?? (api ? 90 : 200)*1048576)/1048576) + ' MB';
  if (needsInvite) {
    $('backend-status').textContent = '在线浏览';
    $('key-field').hidden = true;
    document.querySelector('.dropzone').hidden = $('capture-label').hidden = true;
    $('submit-job').disabled = true;
    $('submit-job').textContent = '请用团队链接开启重建';
    $('backend-note').textContent = (image ? '单图重建使用一张照片。' : orbit ?
      '静物环拍需要绕着静止物体拍摄。' : '动态 4DGS 可重建运动中的主体，建议拍摄 2–5 秒。') +
      '扫描团队二维码或打开专用链接，即可拍摄或上传。';
    return;
  }

  $('backend-status').textContent = online ? '重建服务在线' : service.mode ? '浏览模式' : '正在连接';
  for (const el of document.querySelectorAll('#upload-form input,#remove,.modes button')) el.disabled = busy || running;
  $('submit-job').disabled = running || busy || !ready || !selectedFile();
  $('submit-job').textContent = running ? '重建中…' : !ready ? (image ? '等待重建服务' : '视频重建未开启') : busy ? '上传中…' :
    image ? '开始单图重建' : orbit ? '开始静态 3DGS 重建' : demo ? '运行视频演示' : '开始 4DGS 重建';
  $('backend-note').textContent = service.mode === 'offline' ?
    '暂时连不上重建服务，正在自动重连。可尝试切换网络。' : image ?
    ready ? service.capabilities.static.engine + ' · 单张照片重建，支持下载完整 PLY。' : '单图重建服务尚未就绪。' :
    orbit ? (ready ? '保持物体静止，用手机主摄沿弧线缓慢绕拍，让物体保持在画面中央。保持焦距和光线稳定，背景有纹理更易对齐。' : '静物环拍需要启用多视角重建服务。') :
    demo ? '演示任务返回 Coffee Martini 样例。' :
    !ready ? '动态 4DGS 服务尚未就绪。' :
    '保持手机平稳，拍摄运动中的主体，建议连续录制 2–5 秒。重建后可播放、拖动时间轴和调整视角。';
}
async function check() {
  if (needsInvite) { update(); return; }
  const initial = !service.mode;
  try {
    const res = api ? await window.CosTransfer.readGateway(api+'/readyz', {}, 9000) :
      await fetch('/readyz',{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(9000)});
    service = await res.json();
    if (window.CosTransfer.rotating(api) && service.cos_origin !== api) throw Error('云存储地址不匹配');
  }
  catch (e) {
    service = api ? {mode:'offline'} : {};
    if (e.message?.includes('团队邀请已过期')) message(e.message,'error');
  }
  if (initial && kind === 'static' && !selectedFile() && !running && !service.capabilities?.static?.ready) {
    const available = ['video', 'static_video'].find(key => service.capabilities?.[key]?.ready);
    if (available) document.querySelector('[data-kind="' + available + '"]').click();
  }
  update();
}
function selectedFile() { return $('video').files[0] || $('capture').files[0]; }
$('capture').onchange = $('video').onchange = event => {
  const other = event?.target === $('capture') ? 'video' : 'capture';
  $(other).value = '';
  const file = selectedFile();
  document.querySelector('.drop-title').textContent = file ? '重新选择' : kind === 'static' ? '选择照片' :
    kind === 'static_video' ? '选择环拍视频' : '选择动态视频';
  if (!running) message('');
  if (photoURL) URL.revokeObjectURL(photoURL);
  $('photo').hidden = !(kind === 'static' && file);
  if (!$('photo').hidden) $('photo').src = photoURL = URL.createObjectURL(file);
  $('file-row').hidden = !file;
  if (file) {
    $('file-name').textContent = file.name;
    $('file-size').textContent = (file.size/1048576).toFixed(2) + ' MB';
  }
  update();
};
const modes = document.querySelectorAll('.modes button');
modes.forEach(b => b.onclick = () => {
  if (kind === b.dataset.kind || busy) return;
  kind = b.dataset.kind;
  modes.forEach(el => el.setAttribute('aria-pressed', el === b));
  const image = kind === 'static';

  $('video').accept = image ? 'image/jpeg,image/png' : 'video/mp4,video/quicktime,video/webm,video/x-matroska';
  $('capture-action').textContent = image ? '直接拍照' : kind === 'video' ? '直接录制动态视频' : '直接录制环拍视频';
  $('capture').accept = image ? 'image/jpeg,image/png' : 'video/*';
  $('video').value = '';
  $('video').onchange();
});
$('upload-form').onsubmit = async event => {
  event.preventDefault();
  const file = selectedFile();
  if (!file || busy || running || !service.capabilities?.[kind]?.ready) return;
  if (kind === 'static' && file.size > 20*1048576) return message('照片不能超过 20 MB','error');
  if (kind !== 'static' && file.size > service.capabilities[kind].max_bytes) return message('视频超过大小限制，请压缩后上传。','error');
  const key = $('studio-key').value.trim();
  if (api && !/^[A-Za-z0-9_-]{16,128}$/.test(key)) {
    $('key-field').hidden = false;
    $('studio-key').focus();
    return message('请输入有效的团队访问码','error');
  }
  busy = true;
  update();
  message('正在上传…');
  const body = new FormData();
  body.append('kind', kind);
  body.append(kind === 'static' ? 'image' : 'video', file);
  try {
    const response = api && service.cos_origin ?
      await window.CosTransfer.upload(api,service.cos_origin,key,kind,file,message) :
      await window.CosTransfer.gateway(api+'/api/jobs',{method:'POST',body,redirect:'error',headers:api ? {'X-Studio-Key':key} : {}});
    const data = await response.json();
    if (api && response.status === 401) {
      $('key-field').hidden = false;
      $('studio-key').value = '';
      try { sessionStorage.removeItem('studio-key:'+api); } catch {}
    }
    if (!response.ok) throw Error(data.detail || '上传失败');
    job = {...data, origin:api};
    running = true;
    try {
      if (api) sessionStorage.setItem('studio-key:'+api,key);
      sessionStorage.setItem('m4dgs-job',JSON.stringify(job));
      if(kind !== 'video') sessionStorage.setItem('infini:'+job.job_id,job.token);
    } catch {
      message('浏览器限制了会话存储，请在此页面下载结果。','error');
    }
    message('上传成功，正在等待处理。','success');
    $('job-result').hidden = $('download').hidden = true;
    $('job-shortcut').hidden = true;
    $('job-section').hidden = true;
    void poll();
  } catch(e) { message(e.message,'error'); }
  finally { busy = false; update(); }
};
function request(j,path='',method='GET') {
  if (method === 'GET') return window.CosTransfer.readGateway(api+'/api/jobs/'+j.job_id+path,{'X-Job-Token':j.token},12000);
  return window.CosTransfer.gateway(api+'/api/jobs/'+j.job_id+path,{method,redirect:'error',headers:{'X-Job-Token':j.token},cache:'no-store'});
}
async function poll() {
  clearTimeout(timer);
  const j = job;
  if (!j?.job_id || !j.token) return;
  try {
    const response = await request(j);
    const data = await response.json();
    if(j !== job) return;
    if(!response.ok) { running=false; update(); return message(data.detail || '任务不可用','error'); }
    $('job-section').hidden = false;
    const steps = stages[data.kind || 'video'];
    const done = data.status === 'ready';
    const terminal = done || ['cancelled','failed'].includes(data.status);
    const first = $('job-shortcut').hidden;
    running = !terminal;
    update();
    $('job-shortcut').hidden = false;
    $('job-shortcut').querySelector('span').textContent = done ? '重建完成 · 查看结果' : '任务进度 · '+(states[data.status]||'处理中');
    if ($('studio').open && (first || terminal)) requestAnimationFrame(()=>$('job-section').scrollIntoView({block:'nearest'}));
    $('job-summary').textContent = terminal ? states[data.status] : [states[data.status],steps[data.stage]].filter(Boolean).join(' · ');
    const index = Object.keys(steps).indexOf(data.stage);
    $('job-events').replaceChildren(...Object.entries(steps).map(([stage,label],i)=>{
      const item = document.createElement('li');
      item.textContent = label;
      item.className = done || i < index ? 'done' : data.status==='failed' && stage===data.stage ? 'failed' : '';
      return item;
    }));
    $('cancel').hidden = terminal;
    const staticResult = data.kind === 'static' || data.kind === 'static_video';
    $('download').hidden = !done || !staticResult;
    $('job-result').hidden = !done;
    if(done) {
      $('job-result').href = viewerUrl + '?' + new URLSearchParams({
        kind:staticResult ? 'static' : 'dynamic', job:j.job_id
      });
      message(staticResult ? '模型已就绪，关闭标签页前请保存结果。' :
        service.mode==='demo' ? '演示完成，返回 Coffee Martini 示例。' : '视频重建完成。','success');
    } else if(terminal) message(data.error || states[data.status], 'error');
    else timer = setTimeout(poll,data.kind === 'static' ? 400 : 1500);
  } catch {
    if(j===job) {
      message('连接中断，正在重新读取任务…');
      timer = setTimeout(poll,4000);
    }
  }
}
$('cancel').onclick = async () => {
  try { await request(job,'/cancel','POST'); await poll(); }
  catch { message('取消失败，请检查连接','error'); }
};
$('download').onclick = async () => {
  const j = job;
  $('download').disabled = true;
  try {
    let response;
    if (api && service.cos_origin) {
      message('正在准备高清模型…');
      const {model_url} = await window.CosTransfer.delivery(api+'/api/jobs/'+j.job_id,j.job_id,
        {'X-Job-Token':j.token},service.cos_origin,'model.ply');
      response = await fetch(model_url,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'});
    } else response = await request(j,'/artifacts/model.ply');
    if(!response.ok) throw Error('下载失败');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await response.blob());
    link.download = j.job_id+'.ply';
    link.click();
    message('已开始下载完整 PLY','success');
    setTimeout(()=>URL.revokeObjectURL(link.href),60000);
  } catch(e) { message(e.message,'error'); }
  finally { $('download').disabled = false; }
};
const gallery = document.querySelector('.gallery');
const stage = document.querySelector('.stage');
const frame = $('scene-frame');
const viewerUrl = document.querySelector('a.open-viewer').href;
const scenes = {};
const engines = {
  photo:'InfiniSplat v1 · 单张照片重建',
  multiview:'N3DV · 30,000 次迭代',
  clip:'单目视频 · 片段抽帧与动态高斯重建',
};
const small = matchMedia('(pointer:coarse), (max-width:760px)');
let selected;
const available = () => [...gallery.children];
const updateSize = () => {
  const scene = scenes[selected];
  if (!scene || selected === 'coffee') return;
  const fast = scene.mobile_count && small.matches;
  const size = (fast || scene.format==='splat') && scene.packed_bytes ? scene.packed_bytes :
    fast ? scene.mobile_count * 32 : scene.model_bytes;
  $('size').previousElementSibling.textContent = fast ? '轻量预览' : '完整模型';
  $('size').textContent = (size / 1048576).toFixed(1)+' MiB';
};
small.addEventListener('change', updateSize);

function selectScene(id, start = false) {
  const scene = scenes[id];
  const isStatic = scene.kind === 'static';
  const orbit = scene.source_kind === 'static_video';
  const multiview = scene.type === 'multiview';
  const buttons = available();
  const active = gallery.querySelector('[data-scene="'+id+'"]');
  const number = n => String(n).padStart(2,'0');
  $('counter').textContent = number(buttons.indexOf(active)+1)+' / '+number(buttons.length);
  $('prev').disabled = $('next').disabled = buttons.length < 2;
  if (id === selected && !frame.hidden && start) {
    stage.scrollIntoView({block:'nearest'});
    return;
  }
  selected = id;
  for (const button of buttons) button.setAttribute('aria-pressed',button === active);
  document.querySelector('h1').textContent = $('current').textContent = $('detail-title').textContent = scene.title;
  $('format').textContent = isStatic ? '3DGS' : '4DGS';
  $('scene-type').textContent = orbit ? '静物环拍' : isStatic ? '单图重建' : multiview ? '多机位训练' : '单目视频重建';
  $('engine').textContent = orbit ? scene.backend : scene.rendered
    ? scene.backend + ' · CPU 单图重建，封面由高斯模型渲染'
    : engines[scene.type];
  for (const link of [$('render-preview'), $('detail-preview')]) {
    link.hidden = !scene.rendered;
    link.href = scene.cover;
  }
  $('credit').hidden = !scene.credit;
  $('source').textContent = scene.credit || '';
  $('source').href = scene.source || '';
  $('license').hidden = !scene.license;
  $('license').href = scene.license || '';
  $('license').textContent = scene.licenseLabel || 'CC BY 2.0';
  document.querySelector('.metrics').hidden = !multiview;
  document.querySelector('.model-metrics').hidden = multiview;
  if (!multiview) {
    $('points').textContent = (scene.gaussian_count/10000).toFixed(1)+' 万';
    $('dimensions').previousElementSibling.textContent = orbit ? '关键帧尺寸' : isStatic ? '原图尺寸' : '循环时长';
    $('dimensions').textContent = isStatic ? scene.width+'×'+scene.height : scene.duration_seconds+' 秒';
    const summary = isStatic ? (orbit ? 'COLMAP + 多视角深度' :
      (scene.rendered ? 'Depth Anything V2' : 'InfiniSplat v1')) : '单目视频';
    $('summary').textContent = summary + ' · ' + $('points').textContent + '高斯点';
    updateSize();
  } else $('summary').textContent = 'N3DV   ·   动态高斯重建';
  for (const link of document.querySelectorAll('a.open-viewer')) link.href = scene.url;
  stage.style.backgroundImage = 'url("'+(scene.preview || scene.cover)+'")';
  frame.title = scene.title + ' ' + $('format').textContent;
  $('play-demo').querySelector('span').textContent = isStatic ? '进入场景' : '播放场景';
  document.querySelector('.overlay').hidden = start;
  document.querySelector('.scene-bar').hidden = !start;
  stage.classList.toggle('playing', start);
  frame.hidden = !start;
  if (start) {
    // Start the tiny interactive model alongside the viewer scripts. The
    // iframe joins the same request once the renderer has initialized.
    if (isStatic && small.matches && scene.quick_sha256 && window.GalleryModels) {
      const demo = {...scene, publicDemo:true, mobile:true,
                    gaussian_count:scene.mobile_count || scene.gaussian_count};
      if (!GalleryModels.has(demo)) GalleryModels.request(demo,true).promise.catch(()=>{});
    }
    frame.src = scene.url;
    showStage();
  } else {
    frame.removeAttribute('src');
  }
}
const shortScreen = matchMedia('(max-height:540px) and (orientation:landscape)');
function showStage() {
  requestAnimationFrame(() => {
    if (!frame.hidden) stage.scrollIntoView({block:shortScreen.matches ? 'start' : 'nearest'});
  });
}
shortScreen.addEventListener('change', showStage);
$('exit').onclick = () => { selectScene(selected); $('play-demo').focus({preventScroll:true}); };
$('play-demo').onclick = () => selectScene(selected,true);
for (const [name, offset] of [['prev',-1],['next',1]]) $(name).onclick = () => {
  const items = available();
  if (items.length < 2) return;
  const n = items.findIndex(b => b.dataset.scene === selected);
  selectScene(items[(n+offset+items.length)%items.length].dataset.scene,!frame.hidden);
};
for (const button of document.querySelectorAll('[data-dialog]')) button.onclick = () => {
  const dialog = $(button.dataset.dialog);
  dialog.showModal();
  dialog.scrollTop = button.id==='job-shortcut' ? dialog.scrollHeight : 0;
};
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.querySelector('.close').onclick = () => dialog.close();
  dialog.onclick = e => {
    const r = dialog.getBoundingClientRect();
    if (e.target===dialog && (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom)) dialog.close();
  };
}
$('remove').onclick = () => {
  $('video').value = '';
  $('video').onchange();
  $('video').focus();
};


async function loadExample(entry) {
  const {id, type} = entry;
  if (type === 'multiview') return {...entry, kind:'dynamic', cover:'./demo/coffee.jpg', url:viewerUrl};
  const base = './demo/scenes/' + id;
  const response = await fetch(base+'/manifest.json?v=gallery1');
  if (!response.ok) throw Error('无法读取场景 ' + id);
  const m = await response.json();
  const clip = type === 'clip';
  if (m.scene_id !== id || m.kind !== (clip ? 'dynamic' : 'static')) throw Error('无效场景 ' + id);
  const url = viewerUrl + (clip ? '?clip=' : '?v=gallery1&kind=static&scene=') + id;
  const rendered = m.format === 'splat';
  const cover = base + '/' + (entry.cover || (clip || rendered ? 'cover.jpg' : 'cover.png'));
  const preview = api ? base + '/preview.jpg' : cover;
  return {...m, ...entry, cover, preview, url, rendered};
}
function loadGallery() {
  Promise.allSettled(window.demoScenes.map(loadExample)).then(results=>{
    for (const result of results) {
      if (result.status === 'rejected') {
        console.warn(result.reason);
        continue;
      }
      const scene = result.value;
      scenes[scene.id] = scene;
      const button = $('scene-card').content.firstElementChild.cloneNode(true);
      button.dataset.scene = scene.id;
      const thumbnail = button.querySelector('img');
      thumbnail.loading = 'lazy';
      thumbnail.src = scene.preview || scene.cover;
      button.querySelector('.flag').textContent = scene.kind === 'static' ? '3DGS' : '4DGS';
      button.querySelector('.caption').prepend(scene.title);
      button.querySelector('.caption span').textContent = scene.kind === 'static' ?
        (scene.source_kind === 'static_video' ? '单视频重建' : '单图重建') :
        scene.type === 'clip' ? '单目视频' : '多机位训练';
      button.onclick = () => selectScene(scene.id,true);
      gallery.append(button);
    }
    selectScene(scenes.courtyard ? 'courtyard' : 'coffee');
    $('play-demo').disabled = false;
  });
  fetch(hosted ? './demo/results.json' : '/api/demo').then(r=>r.json()).then(data=>{
    const metrics = hosted ? data.ours_30000 : data.metrics;
    for (const id of ['psnr','ssim','lpips']) $(id).textContent = metrics[id.toUpperCase()].toFixed(id==='psnr'?2:3);
  }).catch(()=>{ console.warn('动态示例指标不可用'); });
}
// Reserve the tunnel for the upload. Fetch the gallery on closing the dialog.
if (directUpload) {
  $('studio').addEventListener('close', loadGallery, {once:true});
  $('studio').showModal();
} else {
  loadGallery();
}
if (galleryOnly) {
  service = {mode:'gallery'};
  update();
} else {
  check();
  setInterval(()=>{ if (!document.hidden && !running && !busy) check(); },api ? 30000 : 10000);
  poll();
}
