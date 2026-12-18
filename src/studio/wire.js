import * as T from 'three'
// Shared edges were emitted once per adjacent face, doubling line
// rasterization. Pack each undirected edge into one float64 key,
// sort and dedupe: half the segments, same picture.
function uniqueEdges(pairs){
  const keys=new Float64Array(pairs.length/2)
  for(let i=0;i<keys.length;i++)keys[i]=pairs[i*2]*4294967296+pairs[i*2+1]
  keys.sort()
  const out=new Uint32Array(keys.length*2)
  let k=0,prev=-1
  for(const key of keys){
    if(key===prev)continue
    prev=key
    out[k++]=Math.floor(key/4294967296);out[k++]=key%4294967296
  }
  return out.subarray(0,k)
}
export function createWire(body,mesh){
  const {quads,baseIndex,indices}=body
  const edges=[]
  const n=quads?4:3,source=quads||indices
  for(let i=0;i<source.length;i+=n)for(let j=0;j<n;j++){
    let a=source[i+j],b=source[i+(j+1)%n]
    if(quads){a=baseIndex[a];b=baseIndex[b]}
    if(a<b)edges.push(a,b)
  }
  const geometry=new T.BufferGeometry()
  geometry.setIndex(new T.BufferAttribute(uniqueEdges(edges),1))
  const mat=new T.LineBasicMaterial({color:0x26223f,transparent:true,opacity:.6,depthWrite:false})
  const lines=new T.LineSegments(geometry,mat)
  lines.frustumCulled=false;lines.name='Topology guides';lines.renderOrder=3;lines.visible=false
  let refined,layout
  function update(visible){
    lines.visible=visible
    mesh.material.polygonOffset=visible
    mesh.material.polygonOffsetFactor=1;mesh.material.polygonOffsetUnits=1.5
    if(!visible)return
    const position=mesh.geometry.attributes.position,data=mesh.geometry.userData.contactLayout
    if(!data){
      lines.geometry=geometry;geometry.setAttribute('position',position);return
    }
    if(data!==layout){
      const count=data.index.length*2
      if(!refined||count>refined.index.count){
        refined?.dispose()
        refined=new T.BufferGeometry()
        refined.setIndex(new T.BufferAttribute(new Uint32Array(Math.ceil(count/98304)*98304),1))
      }
      const tri=data.index,pairs=[]
      for(let i=0;i<tri.length;i+=3){
        const a=tri[i],b=tri[i+1],c=tri[i+2]
        if(a<b)pairs.push(a,b)
        if(b<c)pairs.push(b,c)
        if(c<a)pairs.push(c,a)
      }
      const unique=uniqueEdges(pairs)
      refined.index.array.set(unique)
      refined.setDrawRange(0,unique.length);refined.index.needsUpdate=true;layout=data
    }
    refined.setAttribute('position',position)
    lines.geometry=refined
  }
  function dispose(){lines.removeFromParent();refined?.dispose();geometry.dispose();mat.dispose()}
  return {lines,update,dispose}
}
