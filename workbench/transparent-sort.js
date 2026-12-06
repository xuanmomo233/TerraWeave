import {DynamicDrawUsage,Frustum,Matrix4,Vector3} from 'three';

const sorters=new WeakMap();
const projection=new Matrix4(),frustum=new Frustum();

export function sortTransparentScene(scene,camera){
 camera.updateWorldMatrix(true,false);
 frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
 scene.traverseVisible(mesh=>{
  const sort=sorters.get(mesh);
  if(!sort)return;
  mesh.updateWorldMatrix(true,false);
  if(!mesh.frustumCulled||frustum.intersectsObject(mesh))sort(camera);
 });
}

function sortFromCamera(mesh,centers,reorder){
 const order=Uint32Array.from({length:centers.length/3},(_,i)=>i),distances=new Float64Array(order.length);
 const eye=new Vector3();
 let previous;
 sorters.set(mesh,camera=>{
  mesh.worldToLocal(camera.getWorldPosition(eye));
  const cell=[eye.x,eye.y,eye.z].map(n=>Math.floor(n*4)).join(',');
  if(cell===previous)return;
  previous=cell;
  for(let i=0;i<order.length;i++){
   const x=centers[i*3]-eye.x,y=centers[i*3+1]-eye.y,z=centers[i*3+2]-eye.z;
   distances[i]=x*x+y*y+z*z;
  }
  order.sort((a,b)=>distances[b]-distances[a]||a-b);
  reorder(order);
 });
}

export function sortTransparentFaces(mesh){
 const {geometry,material}=mesh,index=geometry.index;
 if(!material.transparent||!index||index.count<6)return;
 const original=index.array.slice(),positions=geometry.getAttribute('position');
 const centers=new Float32Array(index.count);
 for(let i=0;i<original.length;i+=3){
  const [a,b,c]=[original[i],original[i+1],original[i+2]];
  centers[i]=(positions.getX(a)+positions.getX(b)+positions.getX(c))/3;
  centers[i+1]=(positions.getY(a)+positions.getY(b)+positions.getY(c))/3;
  centers[i+2]=(positions.getZ(a)+positions.getZ(b)+positions.getZ(c))/3;
 }
 index.setUsage(DynamicDrawUsage);
 sortFromCamera(mesh,centers,order=>{
  for(let n=0;n<order.length;n++){
   const source=order[n]*3,dest=n*3;
   index.array[dest]=original[source];
   index.array[dest+1]=original[source+1];
   index.array[dest+2]=original[source+2];
  }
  index.needsUpdate=true;
 });
}

export function sortTransparentInstances(mesh){
 if(!mesh.material.transparent||mesh.count<2)return;
 const {instanceMatrix}=mesh,original=instanceMatrix.array.slice(),cells=mesh.userData.ps;
 mesh.geometry.computeBoundingBox();
 const center=mesh.geometry.boundingBox.getCenter(new Vector3()),centers=new Float32Array(mesh.count*3);
 for(let i=0;i<mesh.count;i++){
  const start=i*16;
  centers[i*3]=original[start+12]+center.x;
  centers[i*3+1]=original[start+13]+center.y;
  centers[i*3+2]=original[start+14]+center.z;
 }
 instanceMatrix.setUsage(DynamicDrawUsage);
 sortFromCamera(mesh,centers,order=>{
  for(let i=0;i<order.length;i++){
   const from=order[i]*16;
   instanceMatrix.array.set(original.subarray(from,from+16),i*16);
  }
  mesh.userData.ps=Array.from(order,i=>cells[i]);
  instanceMatrix.needsUpdate=true;
 });
}
