// Never send job credentials to a URL supplied by the query string.
window.StaticSceneProfile = {
    async resolve(params) {
        const scene = params.get('scene');
        const id = params.get('job');
        if (scene !== null) {
            const entry = window.demoScenes.find(item => item.id === scene);
            if (id || entry?.type !== 'photo') throw Error('无效展示场景');
            return this.load('./demo/scenes/' + scene, scene, {}, entry);
        }
        if (!id) return null;
        const {base,headers} = this.jobAccess(id);
        return this.load(base, id, headers, false);
    },
    jobAccess(id) {
        const api = document.documentElement.dataset.api || '';
        if (!api && document.documentElement.hasAttribute('data-gallery')) throw Error('请在重建服务中打开任务');
        if (!/^[a-f0-9]{32}$/.test(id)) throw Error('无效任务编号');
        const job = JSON.parse(sessionStorage.getItem('m4dgs-job') || 'null');
        if (api && (job?.origin !== api || job.job_id !== id)) throw Error('请从当前重建任务打开结果');
        const token = sessionStorage.getItem('infini:' + id) || (job?.job_id === id && job.token);
        if (!token) throw Error('请从上传文件的标签页打开结果');
        const headers = {'X-Job-Token': token};
        return {base:api + '/api/jobs/' + id, headers, api};
    },
    async dynamic(params) {
        if (['clip','scene','url','cameraUrl','navigationUrl'].some(key => params.has(key)))
            throw Error('动态任务不能指定其他场景或资源地址');
        const id = params.get('job');
        const {base,headers,api} = this.jobAccess(id);
        const transfer = window.CosTransfer;
        const response = await transfer.readGateway(base+'/result',headers);
        if (!response.ok) throw Error('动态任务不可用，请返回首页刷新');
        const m = await response.json();
        if (m.job_id !== id || m.model_path !== 'artifacts/model.comp' ||
            m.camera_path !== 'artifacts/camera.json' || !Number.isSafeInteger(m.model_bytes) || m.model_bytes < 8)
            throw Error('无效的动态重建结果');
        if (transfer.rotating(api) && m.cos_origin !== api) throw Error('云存储地址不匹配');
        const files = m.cos_origin ? await transfer.delivery(base,id,headers,m.cos_origin,'model.comp') :
            {headers,model_url:base+'/artifacts/model.comp',camera_url:base+'/artifacts/camera.json'};
        return {...files,model_bytes:m.model_bytes};
    },
    async load(base, id, headers, demo) {
        const response = demo ? await fetch(base+'/manifest.json?v=gallery1', {headers, redirect:'error'}) :
            await window.CosTransfer.readGateway(base+'/result', headers);
        if (!response.ok) throw Error('任务不可用，请返回首页刷新');
        const m = await response.json();
        if ((demo ? m.scene_id : m.job_id) !== id || m.kind !== 'static' ||
            !Number.isInteger(m.gaussian_count) || m.gaussian_count < 1 || m.gaussian_count > 1500000 ||
            !Number.isSafeInteger(m.model_bytes)) throw Error('无效的静态场景');
        if (demo && m.format === 'splat') {
            if (m.gaussian_count > 420000 || m.model_bytes !== 32*m.gaussian_count)
                throw Error('无效的静态重建结果');
            return {...m, publicDemo:true, headers, mobile:true, title:demo.title, point_budget:420000,
                    renderer_profile:'infini-static', camera_url:base+'/camera.json', model_url:base+'/mobile.splat'};
        }
        if (m.model_bytes < 56*m.gaussian_count || m.model_bytes > 56*m.gaussian_count + 8192)
            throw Error('无效的静态重建结果');
        const files = demo ? base : base + "/artifacts";
        const quality = new URLSearchParams(location.search).get('quality');
        const available = Number.isInteger(m.mobile_count) && m.mobile_count>0 &&
                          m.mobile_count<=Math.min(420000,m.gaussian_count);
        const hasQuick = !demo && available && Number.isInteger(m.quick_count) &&
                         m.quick_count > 0 && m.quick_count < m.mobile_count;
        const useCos = !demo && !!m.cos_origin;
        const quick = hasQuick && ((!quality && !useCos) || quality==='quick');
        const mobile = available && (quick || quality==='fast' || (useCos && !quality) ||
            (quality!=='full' && matchMedia('(pointer:coarse), (max-width:760px)').matches));
        if (available) {
            const url = new URL(location.href);
            url.searchParams.set('quality', quick ? 'fast' : mobile ? 'full' : hasQuick ? 'quick' : 'fast');
            const link = document.createElement('a');
            link.id='quality-switch';
            link.href=url.href;
            link.textContent=quick ? '快速预览 · 切换轻量' : mobile ? '轻量版 · 切换高清' :
                hasQuick ? '高清版 · 快速预览' : '高清版 · 切换轻量';
            document.body.append(link);
        }
        const name = quick ? 'quick.splat' : mobile ? 'mobile.splat' : 'model.ply';
        const delivery = useCos ? await window.CosTransfer.delivery(base,id,headers,m.cos_origin,name) :
            {headers, camera_url:files+'/camera.json', model_url:files+'/'+name};
        const packedCount = quick ? m.quick_count : m.mobile_count;
        return {...m, publicDemo:!!demo, mobile, title:demo?.title, gaussian_count:mobile ? packedCount : m.gaussian_count,
                model_bytes:mobile ? 32*packedCount : m.model_bytes, ...delivery, scene_id:id, point_budget:1500000, renderer_profile:'infini-static'};
    },
    interactiveCameras(list) { return list.slice(0,1); },
};
