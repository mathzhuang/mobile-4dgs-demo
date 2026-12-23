// Profile-scoped native-clip accumulation; baseline and dynamic rendering stay on their original framebuffer.
(function(root){
 'use strict';
 function create(gl,precision=32){
  if(!gl.getExtension('EXT_color_buffer_float'))throw new Error('Static precision renderer requires EXT_color_buffer_float');
  if(precision===32&&!gl.getExtension('EXT_float_blend'))throw new Error('Static precision renderer requires EXT_float_blend for RGBA32F');
  let fbo=null,texture=null,width=0,height=0;
  const status={precision,format:precision===32?'RGBA32F':'RGBA16F',width:0,height:0,complete:false};
  function ensure(){
   const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
   if(fbo&&width===w&&height===h)return;
   if(fbo)gl.deleteFramebuffer(fbo);if(texture)gl.deleteTexture(texture);
   const old=gl.getParameter(gl.TEXTURE_BINDING_2D);
   texture=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,texture);
   gl.texStorage2D(gl.TEXTURE_2D,1,precision===32?gl.RGBA32F:gl.RGBA16F,w,h);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
   fbo=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
   gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,0);
   status.complete=gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE;
   gl.bindTexture(gl.TEXTURE_2D,old);width=w;height=h;status.width=w;status.height=h;
   if(!status.complete){gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.deleteFramebuffer(fbo);gl.deleteTexture(texture);fbo=texture=null;throw new Error("Static RGBA32F framebuffer incomplete");}
  }
  return {status,begin(){ensure();gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);},
   end(){gl.bindFramebuffer(gl.READ_FRAMEBUFFER,fbo);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,null);
    gl.blitFramebuffer(0,0,width,height,0,0,width,height,gl.COLOR_BUFFER_BIT,gl.NEAREST);gl.bindFramebuffer(gl.FRAMEBUFFER,null);},
   read(){ensure();const out=new Float32Array(width*height*4);gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.readPixels(0,0,width,height,gl.RGBA,gl.FLOAT,out);gl.bindFramebuffer(gl.FRAMEBUFFER,null);return {width,height,rgba:out};},
   dispose(){if(fbo)gl.deleteFramebuffer(fbo);if(texture)gl.deleteTexture(texture);fbo=texture=null;}};
 }
 root.StaticFloatTarget={create};
})(typeof window!=='undefined'?window:globalThis);
