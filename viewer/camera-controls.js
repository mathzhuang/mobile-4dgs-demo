/* Static CV camera navigation. No renderer, projection, model or dynamic state. */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.StaticCameraControls = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';
    const dot = (a,b) => a.reduce((s,v,i)=>s+v*b[i],0);
    const add = (a,b) => a.map((v,i)=>v+b[i]);
    const sub = (a,b) => a.map((v,i)=>v-b[i]);
    const mul = (a,s) => a.map(v=>v*s);
    const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
    const norm = a => Math.hypot(...a);
    const unit = a => mul(a,1/norm(a));
    const clamp = (v,a,b) => Math.max(a,Math.min(b,v));
    const vector = a => Array.isArray(a)&&a.length===3&&a.every(Number.isFinite);
    const rotate = (v,axis,t) => add(add(mul(v,Math.cos(t)),mul(cross(axis,v),Math.sin(t))),mul(axis,dot(axis,v)*(1-Math.cos(t))));
    // Rigid, column-major OpenCV pose: local x right, y down, z forward.
    function inversePose(m) {
        if (!m || m.length!==16 || !Array.from(m).every(Number.isFinite)) throw Error('Invalid rigid camera pose');
        const out=[m[0],m[4],m[8],0,m[1],m[5],m[9],0,m[2],m[6],m[10],0,0,0,0,1];
        for(let i=0;i<3;i++) out[12+i]=-(out[i]*m[12]+out[4+i]*m[13]+out[8+i]*m[14]);
        return out;
    }
    function configuration(c) {
        if(c==null) return null; // No inferred safety region from Gaussian extents.
        if(c.version!==1 || c.coordinate_frame!=='initial_camera' || c.units!=='scene') throw Error('navigation requires version=1, initial_camera and scene units');
        const b=c.local_aabb;
        if(!b || !vector(b.min)||!vector(b.max)||b.min.some((v,i)=>v>0||b.max[i]<0||v>=b.max[i])) throw Error('local_aabb must contain initial camera origin');
        const up=c.world_up??[0,-1,0];
        if(!vector(up)||norm(up)<1e-8) throw Error('Invalid world_up');
        if(!Number.isFinite(c.speed)||c.speed<=0) throw Error('navigation speed must be positive scene units/second');
        const pitch=c.max_pitch_degrees??80;
        if(!Number.isFinite(pitch)||pitch<=0||pitch>=90) throw Error('Invalid pitch limit');
        if(c.max_horizontal_radius!=null&&(!Number.isFinite(c.max_horizontal_radius)||c.max_horizontal_radius<=0)) throw Error('Invalid horizontal radius');
        if(c.vertical_limits!=null&&(!Array.isArray(c.vertical_limits)||c.vertical_limits.length!==2||!c.vertical_limits.every(Number.isFinite)||c.vertical_limits[0]>0||c.vertical_limits[1]<0)) throw Error('Invalid vertical limits');
        return { ...c,local_aabb:{min:b.min.slice(),max:b.max.slice()},world_up:unit(up),max_pitch_degrees:pitch,vertical_limits:c.vertical_limits?.slice(),limit_orbit:c.limit_orbit!==false };
    }
    class Controller {
        constructor(w2c,config=null) { this.mode='orbit'; this.load(w2c,config); }
        load(w2c,config=null) {
            this.original=Array.from(w2c); this.initial=inversePose(w2c);
            this.config=configuration(config); this.up=this.config?.world_up??[0,-1,0];
            this.anchor=this.initial.slice(12,15); this.axes=[0,4,8].map(i=>this.initial.slice(i,i+3));
            for(let i=0;i<3;i++) if(Math.abs(norm(this.axes[i])-1)>1e-4||this.axes.some((a,j)=>i!==j&&Math.abs(dot(a,this.axes[i]))>1e-4)) throw Error('Camera rotation must be orthonormal');
            this.basePitch=Math.asin(clamp(dot(this.axes[2],this.up),-1,1));
            this.pitchLimit=(this.config?.max_pitch_degrees??80)*Math.PI/180;
            if(this.config&&Math.abs(this.basePitch)>this.pitchLimit+1e-6) throw Error('Initial camera exceeds configured pitch limit');
            this.mode='orbit'; this.reset();
        }
        reset() { this.stop();this.pose=this.initial.slice();this.lookAxes=this.axes.map(a=>a.slice());this.lookBasePitch=this.basePitch;this.yaw=0;this.pitch=this.basePitch;this.message=null;return this.original.slice(); }
        stop() { this.keys=new Set();this.stick=[0,0];this.lastTime=null; }
        setMode(mode,w2c) {
            if(!['orbit','free'].includes(mode)) throw Error('Invalid camera mode');
            this.stop();
            if(mode===this.mode) return w2c ? Array.from(w2c) : this.view();
            this.message=null;
            if(mode==='free') {
                const pose=w2c?inversePose(w2c):this.pose.slice(),p=pose.slice(12,15),pitch=Math.asin(clamp(dot(pose.slice(8,11),this.up),-1,1));
                // Preserve a valid current pose. Never teleport an out-of-bounds
                // legacy view into the safety region; request an explicit reset.
                if((this.config&&!this.contains(p))||Math.abs(pitch)>this.pitchLimit+1e-6) {
                    this.message='当前位置或俯仰超出自由范围，请先复位';return w2c?Array.from(w2c):this.view();
                }
                this.pose=pose;this.lookAxes=[0,4,8].map(i=>pose.slice(i,i+3));this.lookBasePitch=pitch;this.pitch=pitch;this.yaw=0;
            }
            this.mode=mode;
            if(w2c) this.pose=inversePose(w2c);
            return this.view();
        }
        view() { return inversePose(this.pose); }
        look(dx,dy) {
            if(this.mode!=='free') return;
            this.yaw+=dx;this.pitch=clamp(this.pitch+dy,-this.pitchLimit,this.pitchLimit);
            const yawAxes=this.lookAxes.map(v=>rotate(v,mul(this.up,-1),this.yaw));
            let forward=sub(yawAxes[2],mul(this.up,dot(yawAxes[2],this.up)));
            if(norm(forward)<1e-8) forward=yawAxes[0];
            const right=unit(cross(unit(forward),this.up));
            yawAxes.forEach((v,j)=>this.pose.splice(j*4,3,...rotate(v,right,this.pitch-this.lookBasePitch)));
        }
        local(p) { const delta=sub(p,this.anchor);return this.axes.map(a=>dot(a,delta)); }
        contains(p) {
            const c=this.config;if(!c)return false;
            const a=this.local(p),r=sub(p,this.anchor),h=dot(r,this.up),eps=1e-9;
            return a.every((v,i)=>v>=c.local_aabb.min[i]-eps&&v<=c.local_aabb.max[i]+eps)&&
                (c.max_horizontal_radius==null||norm(sub(r,mul(this.up,h)))<=c.max_horizontal_radius+eps)&&
                (!c.vertical_limits||(h>=c.vertical_limits[0]-eps&&h<=c.vertical_limits[1]+eps));
        }
        // Clip a motion segment to the intersection of fixed convex constraints.
        // No projection/bounce, no moving bounds, and no assumption of metres.
        constrain(from,to) {
            const c=this.config;if(!c) return from.slice();
            const a=this.local(from),b=this.local(to),d=sub(b,a);let t=1;
            for(let i=0;i<3;i++) {
                if(d[i]>0)t=Math.min(t,(c.local_aabb.max[i]-a[i])/d[i]);
                if(d[i]<0)t=Math.min(t,(c.local_aabb.min[i]-a[i])/d[i]);
            }
            const worldDelta=sub(to,from),relative=sub(from,this.anchor);
            if(c.vertical_limits) {
                const height=dot(relative,this.up),dy=dot(worldDelta,this.up);
                if(dy>0)t=Math.min(t,(c.vertical_limits[1]-height)/dy);
                if(dy<0)t=Math.min(t,(c.vertical_limits[0]-height)/dy);
            }
            if(c.max_horizontal_radius!=null) {
                const p=sub(relative,mul(this.up,dot(relative,this.up))),v=sub(worldDelta,mul(this.up,dot(worldDelta,this.up)));
                const A=dot(v,v),B=2*dot(p,v),C=dot(p,p)-c.max_horizontal_radius**2;
                if(A>1e-20)t=Math.min(t,(-B+Math.sqrt(Math.max(0,B*B-4*A*C)))/(2*A));
            }
            return add(from,mul(worldDelta,clamp(t,0,1)));
        }
        boundOrbit(w2c) {
            if(this.mode!=='orbit'||!this.config?.limit_orbit) return w2c;
            const pose=inversePose(w2c),p=this.constrain(this.pose.slice(12,15),pose.slice(12,15));
            pose.splice(12,3,...p);this.pose=pose;return this.view();
        }
        step(seconds) {
            if(this.mode!=='free'||!this.config) return this.view();
            const k=this.keys;
            let x=Number(k.has('KeyD'))-Number(k.has('KeyA'))+this.stick[0];
            let z=Number(k.has('KeyW'))-Number(k.has('KeyS'))-this.stick[1];
            let y=Number(k.has('KeyE'))-Number(k.has('KeyQ'));
            const length=Math.hypot(x,z,y);if(length>1){x/=length;z/=length;y/=length;}
            let f=this.pose.slice(8,11);f=sub(f,mul(this.up,dot(f,this.up)));
            if(norm(f)<1e-8) return this.view();
            f=unit(f);const right=unit(cross(f,this.up));
            const distance=this.config.speed*Math.max(0,Math.min(seconds,.1));
            const delta=mul(add(add(mul(right,x),mul(f,z)),mul(this.up,y)),distance);
            const p=this.pose.slice(12,15);this.pose.splice(12,3,...this.constrain(p,add(p,delta)));
            return this.view();
        }
        tick(now) {
            const dt=this.lastTime==null?0:(now-this.lastTime)/1000;this.lastTime=now;
            return this.step(dt);
        }
        snapshot(w2c=null) {const pose=w2c?inversePose(w2c):this.pose;return {mode:this.mode,position:pose.slice(12,15),w2c:w2c?Array.from(w2c):this.view(),c2w:pose.slice(),local_position:this.local(pose.slice(12,15)),translation_enabled:Boolean(this.config),config:this.config,keys:[...this.keys],stick:this.stick.slice(),yaw:this.yaw,pitch:this.pitch};}
    }
    function stickValue(x,y,deadzone=.15) {
        const r=Math.hypot(x,y);if(r<=deadzone)return [0,0];
        return [x/r,y/r].map(v=>v*(Math.min(r,1)-deadzone)/(1-deadzone));
    }
    function attach({canvas,getView,setView,onTakeControl=()=>{},win=window,doc=document}) {
        let controller=null,source=null,enabled=false,stickPointer=null,lookPointer=null,lastLook=null,stickOrigin=null;
        const removers=[];
        const listen=(target,event,fn,opts)=>{target.addEventListener(event,fn,opts);removers.push(()=>target.removeEventListener(event,fn,opts));};
        const ui=doc.createElement('section');ui.id='static-navigation';ui.hidden=true;
        ui.innerHTML='<div class="navigation-toolbar" role="group" aria-label="静态场景相机"><button type="button" data-mode="orbit">环绕</button><button type="button" data-mode="free" title="保留当前位置；超出安全范围时请先复位">自由探索</button><button type="button" data-reset>复位</button><span class="navigation-status" role="status"></span></div><div class="navigation-stick" aria-label="移动摇杆"><span class="navigation-knob"></span></div><div class="navigation-hint">左摇杆移动 · 右侧滑动转头<br>WASD 移动 · Q/E 升降</div>';
        doc.body.appendChild(ui);
        const stick=ui.querySelector('.navigation-stick'),knob=ui.querySelector('.navigation-knob');
        const editing=e=>Boolean(e.target?.closest?.('input,textarea,select,button,[contenteditable="true"]'));
        function release() {
            controller?.stop();
            for(const [el,id] of [[stick,stickPointer],[canvas,lookPointer]])if(id!=null){try{el.releasePointerCapture(id);}catch{}}
            stickPointer=lookPointer=null;lastLook=stickOrigin=null;knob.style.transform='translate(0px,0px)';
        }
        function paint() {
            const free=enabled&&controller?.mode==='free';
            ui.hidden=!enabled;ui.dataset.mode=free?'free':'orbit';canvas.classList.toggle('static-free-look',Boolean(free));
            for(const b of ui.querySelectorAll('[data-mode]'))b.setAttribute('aria-pressed',String(b.dataset.mode===controller?.mode));
            ui.querySelector('.navigation-status').textContent=controller?.message??(controller?.config?(free?'摇杆或 WASD 移动 · 拖动转向':'环绕 · 配置边界生效'):'未配置安全范围：自由探索仅转头');
            stick.setAttribute('aria-disabled',String(!controller?.config));
        }
        function reset() {if(!enabled)return;release();onTakeControl();setView(controller.reset());paint();}
        function mode(value) {if(!enabled)return;release();onTakeControl();setView(controller.setMode(value,getView()));paint();}
        listen(ui,'click',e=>{const b=e.target.closest('button');if(!b)return;if(b.hasAttribute('data-reset'))reset();else mode(b.dataset.mode);b.blur();});
        const isFree=()=>Boolean(enabled&&controller?.mode==='free');
        const keys=new Set(['KeyW','KeyS','KeyA','KeyD','KeyQ','KeyE']);
        listen(win,'keydown',e=>{
            if(!enabled)return;
            if(editing(e)){release();return;}
            if(e.code==='Home'){e.preventDefault();e.stopImmediatePropagation();reset();return;}
            if(!isFree())return;
            // Do not let legacy camera selection/carousel/jump override a free pose.
            e.stopImmediatePropagation();
            if(keys.has(e.code)){e.preventDefault();controller.keys.add(e.code);onTakeControl();}
        },true);
        listen(win,'keyup',e=>{controller?.keys.delete(e.code);if(isFree()&&keys.has(e.code)){e.preventDefault();e.stopImmediatePropagation();}},true);
        listen(win,'blur',release);listen(doc,'focusin',e=>{if(editing(e))release();});listen(doc,'visibilitychange',()=>{if(doc.hidden)release();});
        listen(win,'orientationchange',release);listen(win,'resize',release);
        // Stop legacy mouse/touch/wheel handlers only in free mode, only on the
        // canvas/stick. Pointer capture keeps simultaneous fingers independent.
        for(const type of ['mousedown','mousemove','mouseup','touchstart','touchmove','touchend','touchcancel','wheel','contextmenu'])listen(canvas,type,e=>{if(isFree()){if(e.cancelable)e.preventDefault();e.stopImmediatePropagation();}},{capture:true,passive:false});
        listen(stick,'pointerdown',e=>{
            if(!isFree()||stickPointer!=null||!controller.config)return;
            e.preventDefault();e.stopPropagation();stickPointer=e.pointerId;
            const r=stick.getBoundingClientRect();stickOrigin=[r.left+r.width/2,r.top+r.height/2,r.width/2];
            stick.setPointerCapture(e.pointerId);updateStick(e);
        });
        function updateStick(e) {
            if(e.pointerId!==stickPointer||!stickOrigin)return;
            const x=(e.clientX-stickOrigin[0])/stickOrigin[2],y=(e.clientY-stickOrigin[1])/stickOrigin[2];
            controller.stick=stickValue(x,y);const r=Math.max(1,Math.hypot(x,y));
            const visualRadius=Math.max(0,stickOrigin[2]-22);
            knob.style.transform=`translate(${x/r*visualRadius}px,${y/r*visualRadius}px)`;
        }
        listen(stick,'pointermove',e=>{if(e.pointerId===stickPointer){e.preventDefault();updateStick(e);}});
        listen(canvas,'pointerdown',e=>{
            if(!isFree()||lookPointer!=null||(e.pointerType==='mouse'&&e.button!==0))return;
            if(e.pointerType!=='mouse'&&e.clientX<win.innerWidth*.45)return;
            e.preventDefault();lookPointer=e.pointerId;lastLook=[e.clientX,e.clientY];canvas.setPointerCapture(e.pointerId);onTakeControl();
        });
        listen(canvas,'pointermove',e=>{
            if(!isFree()||e.pointerId!==lookPointer||!lastLook)return;
            e.preventDefault();controller.look((e.clientX-lastLook[0])*.003,-(e.clientY-lastLook[1])*.003);
            lastLook=[e.clientX,e.clientY];setView(controller.view());
        });
        function end(e) {
            if(e.pointerId===stickPointer){stickPointer=null;stickOrigin=null;if(controller)controller.stick=[0,0];knob.style.transform='translate(0px,0px)';}
            if(e.pointerId===lookPointer){lookPointer=null;lastLook=null;}
        }
        for(const el of [canvas,stick])for(const name of ['pointerup','pointercancel','lostpointercapture'])listen(el,name,end);
        const api={
            load(w2c,config,identity,staticScene=true) {
                release();source=identity;enabled=staticScene;
                if(enabled){try{controller=new Controller(w2c,config);}catch(error){
                    console.warn('Static translation disabled:',error.message);
                    try {controller=new Controller(w2c);} catch {enabled=false;controller=null;console.warn('Static navigation unavailable for non-rigid camera; legacy Viewer retained');}
                }}
                else controller=null;
                paint();
            },
            sync(w2c,config,identity,staticScene) {if(source!==identity||enabled!==staticScene)api.load(w2c,config,identity,staticScene);},
            isFree,hasOrbitBounds:()=>Boolean(enabled&&controller?.config?.limit_orbit),reset,mode,stop:release,
            update(now) {if(isFree())setView(controller.tick(now));},
            bound(w2c) {return enabled?controller.boundOrbit(w2c):w2c;},
            snapshot() {return enabled?{...controller.snapshot(controller.mode==='orbit'?getView():null),stick_pointer:stickPointer,look_pointer:lookPointer}:null;},
            destroy() {release();removers.forEach(f=>f());ui.remove();canvas.classList.remove('static-free-look');}
        };
        return api;
    }
    return {Controller,inversePose,configuration,stickValue,attach};
});
