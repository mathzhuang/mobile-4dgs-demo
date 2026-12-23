// Independent parser for our uncompressed INRIA PLY. No TMC3 or learned decoder.
(function(root) {
    'use strict';
    function decode(bytes, maxPoints = 1000000) {
        if(!Number.isInteger(maxPoints)||maxPoints<1||maxPoints>2000000) throw new Error("Invalid explicit PLY budget");
        if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
        let end = -1;
        for (let i = 0; i < Math.min(bytes.length - 10, 65536); i++) {
            if (bytes[i] === 101 && new TextDecoder().decode(bytes.subarray(i, i+11)) === 'end_header\n') { end = i+11; break; }
        }
        if (end < 0) throw new Error('Missing/oversized PLY header');
        const lines = new TextDecoder().decode(bytes.subarray(0, end)).trim().split('\n').map(x => x.trim());
        if (lines[0] !== 'ply' || lines[1] !== 'format binary_little_endian 1.0') throw new Error('Only binary little-endian INRIA PLY is supported');
        let count = null; const names = [];
        for (const line of lines.slice(2, -1)) {
            const part = line.split(/\s+/);
            if (['comment','obj_info'].includes(part[0])) continue;
            if (part[0] === 'element' && part[1] === 'vertex' && part.length === 3 && count === null) count = Number(part[2]);
            else if (part[0] === 'property' && part[1] === 'float' && part.length === 3 && count !== null) names.push(part[2]);
            else throw new Error('Unsupported PLY element/property');
        }
        if (!Number.isInteger(count) || count < 1 || count > maxPoints || new Set(names).size !== names.length) throw new Error('Invalid PLY count/properties');
        const required = ['x','y','z','f_dc_0','f_dc_1','f_dc_2','opacity','scale_0','scale_1','scale_2','rot_0','rot_1','rot_2','rot_3'];
        const rest = names.filter(n => n.startsWith('f_rest_'));
        if (![0,9].includes(rest.length) || rest.some((_,i) => !names.includes(`f_rest_${i}`)) || required.some(n => !names.includes(n))) throw new Error('Current Viewer requires complete SH degree 0 or 1');
        if (names.some(n => !required.includes(n) && !rest.includes(n) && !['nx','ny','nz'].includes(n))) throw new Error('Unexpected PLY properties');
        const stride = names.length*4;
        if (bytes.length-end !== count*stride) throw new Error('Truncated or oversized PLY body');
        const view = new DataView(bytes.buffer, bytes.byteOffset+end, count*stride);
        const offsets = Object.fromEntries(names.map((n,i) => [n,i*4]));
        const packed = new ArrayBuffer(count*32), floats = new Float32Array(packed), u8 = new Uint8Array(packed);
        const opacity = new Float32Array(count);
        const covariance = new Float32Array(count*6), sh = new Float32Array(count*12), importance = new Float32Array(count);
        const read = (i,n) => { const v = view.getFloat32(i*stride+offsets[n],true); if(!Number.isFinite(v)) throw new Error('Non-finite PLY parameter'); return v; };
        for (let i=0; i<count; i++) {
            for (const n of names) read(i,n);
            const scales = [0,1,2].map(j => Math.exp(read(i,`scale_${j}`)));
            if (scales.some(s => !Number.isFinite(s) || s<=0 || s>1e10)) throw new Error('Invalid activated scale');
            const q = [0,1,2,3].map(j=>read(i,`rot_${j}`));
            const norm = Math.hypot(...q);
            if (norm<1e-12) throw new Error('Zero quaternion');
            const [w,x,y,z] = q.map(v=>v/norm);
            const m = [1-2*(y*y+z*z),2*(x*y+w*z),2*(x*z-w*y),2*(x*y-w*z),1-2*(x*x+z*z),2*(y*z+w*x),2*(x*z+w*y),2*(y*z-w*x),1-2*(x*x+y*y)].map((v,j)=>v*scales[Math.floor(j/3)]);
            const cov = [m[0]*m[0]+m[3]*m[3]+m[6]*m[6],m[0]*m[1]+m[3]*m[4]+m[6]*m[7],m[0]*m[2]+m[3]*m[5]+m[6]*m[8],m[1]*m[1]+m[4]*m[4]+m[7]*m[7],m[1]*m[2]+m[4]*m[5]+m[7]*m[8],m[2]*m[2]+m[5]*m[5]+m[8]*m[8]];
            covariance.set(cov,i*6);
            for(let j=0;j<3;j++) {floats[i*8+j]=read(i,['x','y','z'][j]); floats[i*8+3+j]=scales[j];}
            const logit = read(i,'opacity'); const alpha = logit>=0 ? 1/(1+Math.exp(-logit)) : Math.exp(logit)/(1+Math.exp(logit));
            for(let c=0;c<3;c++) {
                const dc=read(i,`f_dc_${c}`); sh[i*12+c*4]=dc;
                if(rest.length) for(let d=0;d<3;d++) sh[i*12+c*4+d+1]=read(i,`f_rest_${c*3+d}`);
                u8[i*32+24+c]=Math.round(Math.max(0,Math.min(1,.5+.28209479177387814*dc))*255);
            }
            opacity[i]=alpha; u8[i*32+27]=Math.round(alpha*255);
            [w,x,y,z].forEach((v,j)=>u8[i*32+28+j]=Math.max(0,Math.min(255,Math.round(v*128+128))));
            importance[i]=alpha*Math.cbrt(scales[0]*scales[1]*scales[2]);
        }
        if (!covariance.every(Number.isFinite)) throw new Error('Covariance overflows float32');
        return {buffer:packed,covariance,sh,importance,opacity,count};
    }
    // Packed 32-byte records. Reuse the transferred buffer as the center/scale texture source.
    function mobile(buffer, expected) {
        if (!(buffer instanceof ArrayBuffer) || !Number.isInteger(expected) ||
            expected < 1 || expected > 420000 || buffer.byteLength !== expected*32)
            throw Error('Invalid mobile splat length');
        const f = new Float32Array(buffer), b = new Uint8Array(buffer);
        const covariance = new Float32Array(expected*6), sh = new Float32Array(expected*12);
        const opacity = new Float32Array(expected), importance = new Float32Array(expected);
        for (let i=0; i<expected; i++) {
            const j=i*8, k=i*32, o=i*6;
            const a=f[j+3], d=f[j+4], e=f[j+5];
            if (!Number.isFinite(f[j]+f[j+1]+f[j+2]) || !(a>0 && d>0 && e>0 && a+d+e<1e10))
                throw Error('Invalid mobile geometry');
            let w=b[k+28]-128,x=b[k+29]-128,y=b[k+30]-128,z=b[k+31]-128;
            const norm=1/Math.sqrt(w*w+x*x+y*y+z*z);
            if (!Number.isFinite(norm)) throw Error('Invalid mobile rotation');
            w*=norm; x*=norm; y*=norm; z*=norm;
            const ax=a*(1-2*(y*y+z*z)), ay=2*a*(x*y+w*z), az=2*a*(x*z-w*y);
            const bx=2*d*(x*y-w*z), by=d*(1-2*(x*x+z*z)), bz=2*d*(y*z+w*x);
            const cx=2*e*(x*z+w*y), cy=2*e*(y*z-w*x), cz=e*(1-2*(x*x+y*y));
            covariance[o]=ax*ax+bx*bx+cx*cx;
            covariance[o+1]=ax*ay+bx*by+cx*cy;
            covariance[o+2]=ax*az+bx*bz+cx*cz;
            covariance[o+3]=ay*ay+by*by+cy*cy;
            covariance[o+4]=ay*az+by*bz+cy*cz;
            covariance[o+5]=az*az+bz*bz+cz*cz;
            for(let c=0;c<3;c++) sh[i*12+c*4]=(b[k+24+c]/255-.5)/.28209479177387814;
            opacity[i]=b[k+27]/255;
            importance[i]=opacity[i]*Math.cbrt(a*d*e);
        }
        return {buffer,covariance,sh,opacity,importance,count:expected};
    }
    const api={decode,mobile};
    if(typeof module!=='undefined' && module.exports) module.exports=api;
    else root.StaticPLY=api;
})(typeof self!=='undefined'?self:globalThis);
