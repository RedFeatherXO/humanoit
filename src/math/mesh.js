import {kernels, f32, u32} from '../body/kernels.js'

// All runtime geometry uses right-handed, Y-up coordinates and faces +Z.
// Rust/WASM vertex_normals (rust-kernels) for larger meshes: this generic
// pass runs on every epic evaluate and in shape/torso/sculpt/garment
// refits, and the JS triangle loop dominated it. Triangle indices are
// static per mesh, so they stay resident in WASM memory keyed by the
// index array; only positions go in and normals come back. Small meshes
// and non-typed inputs keep the JS loop below (copy overhead would win),
// as does the time until the kernels finish loading.
const normalBuffers=new WeakMap()
function normalsWasm(positions, triangles, out) {
  if(!(positions instanceof Float32Array)||!(out instanceof Float32Array)||
     !(triangles instanceof Uint32Array)||out.length!==positions.length||
     triangles.length<3000)return false
  const api=kernels()
  if(!api?.vertex_normals)return false
  let buf=normalBuffers.get(triangles)
  if(!buf||buf.posLen!==positions.length){
    buf={posLen:positions.length,pp:api.alloc(positions.length),
      tp:api.alloc(triangles.length),op:api.alloc(positions.length)}
    u32(buf.tp,triangles.length).set(triangles)
    normalBuffers.set(triangles,buf)
  }
  f32(buf.pp,positions.length).set(positions)
  api.vertex_normals(buf.pp,buf.tp,triangles.length/3,buf.op,positions.length/3)
  out.set(f32(buf.op,out.length))
  return true
}
export function normals(positions, triangles, out=new Float32Array(positions.length)) {
  if(normalsWasm(positions,triangles,out))return out
  out.fill(0)
  for (let k=0;k<triangles.length;k+=3) {
    const i=3*triangles[k], j=3*triangles[k+1], l=3*triangles[k+2]
    const ax=positions[j]-positions[i], ay=positions[j+1]-positions[i+1], az=positions[j+2]-positions[i+2]
    const bx=positions[l]-positions[i], by=positions[l+1]-positions[i+1], bz=positions[l+2]-positions[i+2]
    const x=ay*bz-az*by, y=az*bx-ax*bz, z=ax*by-ay*bx
    out[i]+=x; out[i+1]+=y; out[i+2]+=z
    out[j]+=x; out[j+1]+=y; out[j+2]+=z
    out[l]+=x; out[l+1]+=y; out[l+2]+=z
  }
  for (let i=0;i<out.length;i+=3) {
    const x=out[i], y=out[i+1], z=out[i+2]
    const inv=1/(Math.sqrt(x*x+y*y+z*z)||1)
    out[i]*=inv; out[i+1]*=inv; out[i+2]*=inv
  }
  return out
}
// Rust/WASM expand_gather for the same gather: the studio figure syncs
// the UV-seam split mesh through expand() per attribute (position,
// normal) on every body change, ~90k render vertices each. The index
// map is static per mesh and stays resident keyed by the map array;
// only source triples go in and expanded triples come back. Small or
// non-typed inputs keep the JS loop, as does the time until the
// kernels finish loading.
const expandBuffers=new WeakMap()
function expandWasm(src, map, out) {
  if(!(src instanceof Float32Array)||!(out instanceof Float32Array)||
     !(map instanceof Uint32Array)||out.length!==map.length*3||
     map.length<3000)return false
  const api=kernels()
  if(!api?.expand_gather)return false
  let buf=expandBuffers.get(map)
  if(!buf||buf.srcLen!==src.length){
    buf={srcLen:src.length,sp:api.alloc(src.length),
      mp:api.alloc(map.length),op:api.alloc(out.length)}
    u32(buf.mp,map.length).set(map)
    expandBuffers.set(map,buf)
  }
  f32(buf.sp,src.length).set(src)
  api.expand_gather(buf.sp,buf.mp,buf.op,map.length,1,0)
  out.set(f32(buf.op,out.length))
  return true
}
export function expand(src, map, out=new Float32Array(map.length*3)) {
  if(expandWasm(src,map,out))return out
  for(let i=0,j=0;i<map.length;i++,j+=3){
    const k=3*map[i]
    out[j]=src[k];out[j+1]=src[k+1];out[j+2]=src[k+2]
  }
  return out
}
export function extent(pos,axis=1) {
  let lo=Infinity,hi=-Infinity
  for(let i=axis;i<pos.length;i+=3) {
    if(pos[i]<lo)lo=pos[i]
    if(pos[i]>hi)hi=pos[i]
  }
  return [lo,hi]
}
export function topology(n,triangles){
  // Two neighbors per incident face, kept in winding order. Counting
  // per triangle (not per corner) and writing through explicit cursor
  // locals keeps the output identical and measured faster at body size.
  const offsets=new Uint32Array(n+1)
  for(let i=0;i<triangles.length;i+=3){
    offsets[triangles[i]+1]+=2
    offsets[triangles[i+1]+1]+=2
    offsets[triangles[i+2]+1]+=2
  }
  for (let i=1;i<=n;i++) offsets[i]+=offsets[i-1]
  const neighbors=new Uint32Array(offsets[n])
  const cursor=new Uint32Array(offsets.subarray(0,n))
  for(let i=0;i<triangles.length;i+=3) {
    const a=triangles[i],b=triangles[i+1],c=triangles[i+2]
    let ca=cursor[a];neighbors[ca]=b;neighbors[ca+1]=c;cursor[a]=ca+2
    let cb=cursor[b];neighbors[cb]=c;neighbors[cb+1]=a;cursor[b]=cb+2
    let cc=cursor[c];neighbors[cc]=a;neighbors[cc+1]=b;cursor[c]=cc+2
  }
  return {offsets,neighbors}
}
export function applySkin4(data) {
  const {jointIds,weights,offsets,baseIndex}=data
  const skinIndices=new Uint16Array(4*baseIndex.length),skinWeights=new Float32Array(skinIndices.length)
  for(let i=0;i<baseIndex.length;i++){
    const v=baseIndex[i],start=offsets[v],end=Math.min(start+4,offsets[v+1])
    let sum=0
    for(let q=start;q<end;q++)sum+=weights[q]
    for(let q=start;q<end;q++){
      const k=i*4+(q-start)
      skinIndices[k]=jointIds[q];skinWeights[k]=weights[q]/sum
    }
  }
  return {skinIndices,skinWeights}
}
export const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v))
export function smooth(a,b,x) {
  const u=clamp((x-a)/(b-a),0,1)
  return u*u*(3-2*u)
}
