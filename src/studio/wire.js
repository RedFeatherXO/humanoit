import * as T from 'three'
// Shared edges were emitted once per adjacent face, doubling line
// rasterization. Pack each undirected edge into one float64 key,
// sort and dedupe: half the segments, same picture. Keys go straight
// into a preallocated typed array; collecting pairs in a JS array
// first cost a third again on top of the sort.
export function edgeIndex(source,n,baseIndex=null){
  const keys=new Float64Array(source.length)
  let count=0
  for(let i=0;i<source.length;i+=n)for(let j=0;j<n;j++){
    let a=source[i+j],b=source[i+(j+1)%n]
    if(baseIndex){a=baseIndex[a];b=baseIndex[b]}
    if(a<b)keys[count++]=a*4294967296+b
  }
  const filled=keys.subarray(0,count)
  filled.sort()
  const out=new Uint32Array(count*2)
  let k=0,prev=-1
  for(let i=0;i<count;i++){
    const key=filled[i]
    if(key===prev)continue
    prev=key
    out[k++]=Math.floor(key/4294967296);out[k++]=key%4294967296
  }
  return out.subarray(0,k)
}
export function createWire(body,mesh){
  const {quads,baseIndex,indices}=body
  // Building the edge index is tens of milliseconds of sort over the
  // whole topology, and the overlay is off by default: defer it to
  // the first visible update instead of paying it on every load.
  const geometry=new T.BufferGeometry()
  const mat=new T.LineBasicMaterial({color:0x26223f,transparent:true,opacity:.6,depthWrite:false})
  const lines=new T.LineSegments(geometry,mat)
  lines.frustumCulled=false;lines.name='Topology guides';lines.renderOrder=3;lines.visible=false
  let refined,layout,built=false
  function update(visible){
    lines.visible=visible
    mesh.material.polygonOffset=visible
    mesh.material.polygonOffsetFactor=1;mesh.material.polygonOffsetUnits=1.5
    if(!visible)return
    const position=mesh.geometry.attributes.position,data=mesh.geometry.userData.contactLayout
    if(!data){
      if(!built){
        geometry.setIndex(new T.BufferAttribute(edgeIndex(quads||indices,quads?4:3,quads?baseIndex:null),1))
        built=true
      }
      lines.geometry=geometry;geometry.setAttribute('position',position);return
    }
    if(data!==layout){
      const count=data.index.length*2
      if(!refined||count>refined.index.count){
        refined?.dispose()
        refined=new T.BufferGeometry()
        refined.setIndex(new T.BufferAttribute(new Uint32Array(Math.ceil(count/98304)*98304),1))
      }
      const unique=edgeIndex(data.index,3)
      refined.index.array.set(unique)
      refined.setDrawRange(0,unique.length);refined.index.needsUpdate=true;layout=data
    }
    refined.setAttribute('position',position)
    lines.geometry=refined
  }
  function dispose(){lines.removeFromParent();refined?.dispose();geometry.dispose();mat.dispose()}
  return {lines,update,dispose}
}
