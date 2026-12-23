// Never send job credentials to a URL supplied by the query string.
window.StaticSceneProfile = {
    async resolve(params) {
        const scene = params.get('scene');
        const id = params.get('job');
        if (scene !== null) {
            const entry = window.demoScenes.find(item => item.id === scene);
            if (id || !['photo','object'].includes(entry?.type)) throw Error('无效展示场景');
            return this.load('./demo/scenes/' + scene, scene, {}, entry);
        }
        if (!id) return null;
        if (document.documentElement.hasAttribute('data-gallery')) throw Error('请在重建服务中打开任务');
        if (!/^[a-f0-9]{32}$/.test(id)) throw Error('无效任务编号');
        const job = JSON.parse(sessionStorage.getItem('m4dgs-job') || 'null');
        const token = sessionStorage.getItem('infini:' + id) || (job?.job_id === id && job.token);
        if (!token) throw Error('请从上传照片的标签页打开结果');
        const headers = {'X-Job-Token': token};
        return this.load('/api/jobs/' + id, id, headers, false);
    },
    async load(base, id, headers, demo) {
        const response = await fetch(base + (demo ? '/manifest.json' : '/result'), {headers, redirect:'error', cache:'no-store'});
        if (!response.ok) throw Error('任务不可用，请返回首页刷新');
        const m = await response.json();
        if ((demo ? m.scene_id : m.job_id) !== id || m.kind !== 'static' ||
            !Number.isInteger(m.gaussian_count) || m.gaussian_count < 1 || m.gaussian_count > 1500000 ||
            !Number.isSafeInteger(m.model_bytes)) throw Error('无效的静态场景');
        if (demo?.type === 'object') {
            if (m.format !== 'splat' || m.gaussian_count > 420000 || m.model_bytes !== 32*m.gaussian_count)
                throw Error('无效的物体模型');
            return {...m, headers, mobile:true, object:demo, point_budget:420000,
                    renderer_profile:'infini-static', camera_url:base+'/camera.json', model_url:base+'/mobile.splat'};
        }
        if (m.model_bytes < 56*m.gaussian_count || m.model_bytes > 56*m.gaussian_count + 8192)
            throw Error('无效的单图重建结果');
        const files = demo ? base : base + "/artifacts";
        const quality = new URLSearchParams(location.search).get('quality');
        const available = Number.isInteger(m.mobile_count) && m.mobile_count>0 &&
                          m.mobile_count<=Math.min(420000,m.gaussian_count);
        const mobile = available && (quality==='fast' ||
            (quality!=='full' && matchMedia('(pointer:coarse), (max-width:760px)').matches));
        if (available) {
            const url = new URL(location.href);
            url.searchParams.set('quality', mobile ? 'full' : 'fast');
            const link = document.createElement('a');
            link.id='quality-switch';
            link.href=url.href;
            link.textContent=mobile ? '轻量版 · 切换高清' : '高清版 · 切换轻量';
            document.body.append(link);
        }
        return {...m, mobile, object:null, gaussian_count:mobile ? m.mobile_count : m.gaussian_count,
                model_bytes:mobile ? 32*m.mobile_count : m.model_bytes, headers, scene_id:id, point_budget:1500000, renderer_profile:'infini-static',
                camera_url:files+'/camera.json', model_url:files+(mobile?'/mobile.splat':'/model.ply')};
    },
    interactiveCameras(list) { return list.slice(0,1); },
};
