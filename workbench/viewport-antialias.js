import {
 LinearFilter, Mesh, MeshBasicMaterial, OrthographicCamera, PlaneGeometry, Scene, WebGLRenderTarget,
} from 'three';

export function createViewportAntialias(renderer){
 let source;
 const resolveScene=new Scene(),resolveCamera=new OrthographicCamera(-1,1,1,-1,0,2);
 resolveCamera.position.z=1;
 const material=new MeshBasicMaterial({toneMapped:false,depthTest:false,depthWrite:false});
 const quad=new Mesh(new PlaneGeometry(2,2),material);
 resolveScene.add(quad);
 return {
  render(scene,camera,enabled){
   const {width,height}=renderer.domElement;
   const limit=renderer.capabilities.maxTextureSize;
   if(!enabled||width*2>limit||height*2>limit){
    renderer.render(scene,camera);return 1;
   }
   if(!source){
    source=new WebGLRenderTarget(width*2,height*2,{minFilter:LinearFilter,magFilter:LinearFilter});
    material.map=source.texture;material.needsUpdate=true;
   }else source.setSize(width*2,height*2);
   const previous=renderer.getRenderTarget(),autoReset=renderer.info.autoReset;
   try{
    renderer.setRenderTarget(source);
    renderer.render(scene,camera);
    renderer.setRenderTarget(previous);
    // Aggregate stats across the scene and its output resolve.
    renderer.info.autoReset=false;
    renderer.render(resolveScene,resolveCamera);
    return 4;
   }finally{
    renderer.setRenderTarget(previous);
    renderer.info.autoReset=autoReset;
   }
  },
  dispose(){
   source?.dispose();
   source=undefined;
   material.dispose();
   quad.geometry.dispose();
  },
 };
}
