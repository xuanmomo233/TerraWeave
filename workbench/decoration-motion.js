import * as THREE from 'three';

const translation=(x,y,z)=>new THREE.Matrix4().makeTranslation(x,y,z);
const axisOf=motion=>new THREE.Vector3(...motion.axis);

export function orientMotion(motion,variant){
 if(!motion)return undefined;
 const turn=new THREE.Matrix4().makeRotationY(-(variant.y??0)*Math.PI/180)
  .multiply(new THREE.Matrix4().makeRotationX(-(variant.x??0)*Math.PI/180));
 const pivot=new THREE.Vector3(...motion.pivot).subScalar(.5).applyMatrix4(turn).addScalar(.5);
 const axis=axisOf(motion).transformDirection(turn);
 return {...motion,pivot:pivot.toArray(),axis:axis.toArray()};
}

export function decorationMatrix(motion,time){
 const seconds=time/1000,axis=axisOf(motion),[x,y,z]=motion.pivot;
 const radians=motion.spin?seconds*motion.spin:
  Math.sin(seconds*(motion.frequency??1))* (motion.amplitude??0);
 let relative;
 if(motion.swell){
  const scale=1+Math.sin(seconds*(motion.frequency??1))*motion.swell;
  relative=new THREE.Matrix4().makeScale(motion.vertical?1:scale,scale,motion.vertical?1:scale);
 }else if(motion.travel){
  relative=translation(...axis.multiplyScalar(Math.sin(seconds*(motion.frequency??1))*motion.travel).toArray());
 }else relative=new THREE.Matrix4().makeRotationAxis(axis,radians);
 return translation(x,y,z).multiply(relative).multiply(translation(-x,-y,-z));
}

export function placeDecoration(mesh,time){
 const {motion,anchor}=mesh.userData;
 mesh.matrix.makeTranslation(...anchor).multiply(decorationMatrix(motion,time));
 mesh.matrixWorldNeedsUpdate=true;
}

export function animatedDecorationMesh(part,anchor,metadata,time=0){
 const mesh=new THREE.Mesh(part.geometry,part.material);
 mesh.matrixAutoUpdate=false;
 mesh.userData={...metadata,motion:part.motion,anchor,worldEffect:true,irisStage:part.material.transparent?'gbuffers_water':'gbuffers_block'};
 placeDecoration(mesh,time);
 return mesh;
}
