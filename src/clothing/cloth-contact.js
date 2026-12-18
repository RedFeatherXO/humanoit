// Refittable triangle tree. Build in the posed frame, keep source indices and
// draw order intact. Shared by body contact and lower layers.
import {kernels,f32,u32} from '../body/kernels.js'
import {positionsVersion} from '../body/frame-version.js'
const {min,max,sqrt}=Math
const trees=new WeakMap()

function treeFor(surface){
  let tree=trees.get(surface)
  const {positions:p,indices:t}=surface
  if(tree?.triangles===t&&tree.positions===p&&tree.count===t.length)return tree
  const n=t.length/3,order=new Uint32Array(n)
  for(let i=0;i<n;i++)order[i]=3*i
  const left=new Int32Array(2*n+1),right=new Int32Array(2*n+1),bounds=new Float32Array(12*n+6)
  let count=0
  // Building the skin tree scans every triangle once per tree level
  // (~146k triangles, ~15 levels), so the inner loops avoid variadic
  // Math.min/max and repeated index walks: fit() compares directly,
  // and the partition test reads a once-computed per-triangle
  // coordinate sum (Float64, same addition order, so the split
  // decisions and the resulting tree are bit-identical).
  const sums=new Float64Array(3*n)
  for(let i=0;i<n;i++){
    const f=3*i,a=t[f]*3,b=t[f+1]*3,c=t[f+2]*3
    sums[f]=p[a]+p[b]+p[c];sums[f+1]=p[a+1]+p[b+1]+p[c+1];sums[f+2]=p[a+2]+p[b+2]+p[c+2]
  }
  function fit(node,start,end){
    const off=6*node
    let x=Infinity,y=x,z=x,X=-x,Y=-x,Z=-x
    for(let i=start;i<end;i++){
      const f=order[i],a=t[f]*3,b=t[f+1]*3,c=t[f+2]*3
      let v=p[a];if(v<x)x=v;if(v>X)X=v
      v=p[b];if(v<x)x=v;if(v>X)X=v
      v=p[c];if(v<x)x=v;if(v>X)X=v
      v=p[a+1];if(v<y)y=v;if(v>Y)Y=v
      v=p[b+1];if(v<y)y=v;if(v>Y)Y=v
      v=p[c+1];if(v<y)y=v;if(v>Y)Y=v
      v=p[a+2];if(v<z)z=v;if(v>Z)Z=v
      v=p[b+2];if(v<z)z=v;if(v>Z)Z=v
      v=p[c+2];if(v<z)z=v;if(v>Z)Z=v
    }
    bounds[off]=x;bounds[off+1]=y;bounds[off+2]=z
    bounds[off+3]=X;bounds[off+4]=Y;bounds[off+5]=Z
  }
  function build(start,end,depth){
    const node=count++,off=6*node
    fit(node,start,end)
    // Leaf size 12 (was 6): halves the node count, so the wide refit
    // on every body-slider frame, sweep, small-patch refits and the
    // tree build all get cheaper; closest() pays ~5% for testing up
    // to 12 faces per leaf. Measured interleaved on a synthetic
    // 75k-vert/149.4k-tri mesh (VM, no GPU): wide refit best
    // 2.38->1.89ms, sweep x1000 0.84->0.80, small patch 0.19->0.18,
    // closest x1000 2.55->2.69 (limit .05). Break-even is roughly
    // 3500 closest queries per wide refit. Shared-edge ties can now
    // resolve to the other incident face; the closest point is the
    // same. The WASM thresholds below are halved with the node
    // count so the same triangle sizes take the WASM paths as before.
    if(end-start<=12){
      left[node]=-start;right[node]=end
      return node
    }
    const dx=bounds[off+3]-bounds[off],dy=bounds[off+4]-bounds[off+1],dz=bounds[off+5]-bounds[off+2]
    const axis=dx>=dy&&dx>=dz?0:dy>=dz?1:2
    const pivot=1.5*(bounds[off+axis]+bounds[off+axis+3])
    let split=start
    for(let i=start;i<end;i++){
      const k=order[i]
      if(sums[k+axis]>=pivot)continue
      order[i]=order[split];order[split++]=k
    }
    if(split===start||split===end||depth>30)split=(start+end)>>>1
    left[node]=build(start,split,depth+1)
    right[node]=build(split,end,depth+1)
    return node
  }
  build(0,n,0)
  // Refit runs on every body evaluate. A leaf's bounds only need its
  // unique vertices (about a third of the triangle corners for a welded mesh),
  // so list their offsets once instead of re-walking order/indices and
  // re-reading shared corners on every refit. Min/max over the unique
  // set is identical to min/max over all corners.
  const leafIndex=new Int32Array(count).fill(-1)
  // Preallocated: a leaf holds at most 18 corners, so 3n offsets and
  // count+1 spans are safe upper bounds; JS array pushes over ~250k
  // entries were a visible slice of build time.
  const leafBuf=new Uint32Array(3*n),leafSpanBuf=new Uint32Array(count+1)
  const seenMark=new Int32Array(p.length/3)
  let leafCursor=0,leafCount=0
  for(let node=0;node<count;node++){
    if(left[node]>0)continue
    leafIndex[node]=leafCount
    leafSpanBuf[leafCount]=leafCursor
    for(let i=-left[node];i<right[node];i++){
      const f=order[i]
      for(let k=0;k<3;k++){
        const v=t[f+k]
        if(seenMark[v]!==node+1){seenMark[v]=node+1;leafBuf[leafCursor++]=v*3}
      }
    }
    leafCount++
  }
  leafSpanBuf[leafCount]=leafCursor
  const leafOffsets=leafBuf.slice(0,leafCursor),leafSpans=leafSpanBuf.slice(0,leafCount+1)
  // Ascending offsets per leaf: refit reads positions in address
  // order instead of triangle-corner order. Min/max over the same
  // unique set, so bounds are unchanged.
  for(let leaf=0;leaf<leafCount;leaf++)
    leafOffsets.subarray(leafSpans[leaf],leafSpans[leaf+1]).sort()
  function fitLeaf(node){
    const off=6*node,leaf=leafIndex[node]
    let x=Infinity,y=x,z=x,X=-x,Y=-x,Z=-x
    for(let i=leafSpans[leaf];i<leafSpans[leaf+1];i++){
      const a=leafOffsets[i],vx=p[a],vy=p[a+1],vz=p[a+2]
      if(vx<x)x=vx;if(vx>X)X=vx
      if(vy<y)y=vy;if(vy>Y)Y=vy
      if(vz<z)z=vz;if(vz>Z)Z=vz
    }
    bounds[off]=x;bounds[off+1]=y;bounds[off+2]=z
    bounds[off+3]=X;bounds[off+4]=Y;bounds[off+5]=Z
  }
  const stack=new Uint32Array(64),distances=new Float64Array(64)
  // Several layers can ask for skin contact in the same posed frame.
  // Avoid walking every triangle again when the sampled skin is identical.
  // Compare the values, as the dynamics engine also reuses arrays.
  const previous=surface.skin?p.slice():null
  function merge(node,a,b){
    for(let k=0;k<3;k++){
      bounds[6*node+k]=min(bounds[6*a+k],bounds[6*b+k])
      bounds[6*node+3+k]=max(bounds[6*a+3+k],bounds[6*b+3+k])
    }
  }
  function refitRegion(node,x,y,z,X,Y,Z,visited){
    const off=node*6
    if(bounds[off]>X||bounds[off+1]>Y||bounds[off+2]>Z||
      bounds[off+3]<x||bounds[off+4]<y||bounds[off+5]<z)return
    if(visited)visited.push(node)
    const a=left[node],b=right[node]
    if(a<=0){fitLeaf(node);return}
    refitRegion(a,x,y,z,X,Y,Z,visited)
    refitRegion(b,x,y,z,X,Y,Z,visited)
    merge(node,a,b)
  }
  // Rust/WASM bvh_refit (rust-kernels) for the full refit below: the
  // body tree has ~25k nodes and a wide evaluate (body slider) refits
  // all of them. Topology buffers are static, only positions are
  // copied per call and bounds copied back; bounds are bit-identical
  // to the JS loop (same min/max over the same unique leaf vertices).
  // Small garment trees stay on JS, where the copies would dominate.
  // Until the kernels finish loading the JS loop runs, the same
  // pattern body evaluate uses; a failed WASM load still throws hard
  // from kernels() instead of silently staying on JS.
  let refitBuf=null,wasmCurrent=false,wasmPrevCurrent=false,wasmBoundsSynced=false
  function ensureRefitBuf(api){
    if(refitBuf)return refitBuf
    refitBuf={pp:api.alloc(p.length),lop:api.alloc(leafOffsets.length),
      lsp:api.alloc(leafSpans.length),lip:api.alloc(count),
      lp:api.alloc(count),rp:api.alloc(count),bp:api.alloc(6*count),
      op:api.alloc(order.length),ip:api.alloc(t.length),
      prevp:previous?api.alloc(p.length):0,
      outp:(api.bvh_closest||api.bvh_changed_box)?api.alloc_f64(8):0,outView:null}
    u32(refitBuf.lop,leafOffsets.length).set(leafOffsets)
    u32(refitBuf.lsp,leafSpans.length).set(leafSpans)
    u32(refitBuf.lip,count).set(leafIndex.subarray(0,count))
    // Int32 topology through a Uint32 view keeps the bit pattern.
    u32(refitBuf.lp,count).set(left.subarray(0,count))
    u32(refitBuf.rp,count).set(right.subarray(0,count))
    u32(refitBuf.op,order.length).set(order)
    u32(refitBuf.ip,t.length).set(t)
    return refitBuf
  }
  function refitWasm(positionsCopied){
    if(count<4096)return false
    const api=kernels()
    if(!api?.bvh_refit)return false
    ensureRefitBuf(api)
    if(!positionsCopied)f32(refitBuf.pp,p.length).set(p)
    api.bvh_refit(refitBuf.pp,refitBuf.lop,refitBuf.lsp,refitBuf.lip,
      refitBuf.lp,refitBuf.rp,refitBuf.bp,count)
    bounds.set(f32(refitBuf.bp,6*count))
    // Positions and bounds in WASM memory now match this frame, so
    // closest() and sweep() can run there too.
    wasmCurrent=!!api.bvh_closest
    wasmBoundsSynced=true
    return true
  }
  function refit(){
    if(previous){
      // Rust/WASM bvh_changed_box (rust-kernels) for the scan below on
      // the big skin tree: it cost ~0.3-0.45ms of JS per refit even
      // when nothing moved, while copying positions in (~0.03ms) also
      // leaves them resident for bvh_refit/closest/sweep. A small
      // patch then only needs its recomputed node bounds patched into
      // WASM memory to keep queries there, instead of invalidating
      // them back to the JS loops. Bounds and query results are
      // unchanged: same changed box, same region refit, same values
      // copied. Small trees and the time until the kernels load keep
      // the JS scan; wasmPrevCurrent tracks whether the resident
      // previous frame still matches `previous` after any JS path.
      if(count>=4096){
        const api=kernels()
        if(api?.bvh_changed_box&&api.bvh_refit){
          ensureRefitBuf(api)
          const buf=refitBuf
          if(!wasmPrevCurrent){
            f32(buf.prevp,p.length).set(previous)
            wasmPrevCurrent=true
          }
          f32(buf.pp,p.length).set(p)
          const code=api.bvh_changed_box(buf.pp,buf.prevp,p.length/3,buf.outp)
          if(code===0){
            if(!wasmCurrent){
              f32(buf.bp,6*count).set(bounds.subarray(0,6*count))
              wasmCurrent=!!api.bvh_closest
              wasmBoundsSynced=true
            }
            return
          }
          previous.set(p)
          if(code===2){refitWasm(true);return}
          if(!buf.outView||buf.outView.buffer!==api.memory.buffer)
            buf.outView=new Float64Array(api.memory.buffer,buf.outp,8)
          const o=buf.outView,visited=[]
          refitRegion(0,o[0],o[1],o[2],o[3],o[4],o[5],visited)
          const wb=f32(buf.bp,6*count)
          // Patching only the visited nodes needs the resident bounds
          // to have been in sync before this frame; otherwise (first
          // refit is a small patch, or a JS refit ran while the
          // kernels loaded) copy them all once.
          if(!wasmBoundsSynced)wb.set(bounds.subarray(0,6*count))
          else for(const node of visited){
            const off=6*node
            wb[off]=bounds[off];wb[off+1]=bounds[off+1];wb[off+2]=bounds[off+2]
            wb[off+3]=bounds[off+3];wb[off+4]=bounds[off+4];wb[off+5]=bounds[off+5]
          }
          wasmCurrent=!!api.bvh_closest
          wasmBoundsSynced=true
          return
        }
      }
      wasmPrevCurrent=false
      wasmBoundsSynced=false
      // A moving stitch normally affects a small patch of skin. The
      // previous coordinates identify every leaf that can have changed,
      // even when vertices have travelled outside their old bounds.
      let x=Infinity,y=x,z=x,X=-x,Y=-x,Z=-x,wide=false
      for(let i=0;i<p.length;i+=3){
        if(previous[i]===p[i]&&previous[i+1]===p[i+1]&&previous[i+2]===p[i+2])continue
        const a=Math.fround(previous[i]),b=Math.fround(previous[i+1]),c=Math.fround(previous[i+2])
        x=min(x,a);y=min(y,b);z=min(z,c)
        X=max(X,a);Y=max(Y,b);Z=max(Z,c)
        // Once the changed box reaches the region limit in any axis a
        // full refit is unavoidable (a body slider moves most of the
        // skin), so stop scanning and resync previous in one copy.
        if(X-x>=.5||Y-y>=.5||Z-z>=.5){wide=true;break}
        previous[i]=p[i];previous[i+1]=p[i+1];previous[i+2]=p[i+2]
      }
      if(wide)previous.set(p)
      else{
        if(x===Infinity)return
        if(X-x<.5&&Y-y<.5&&Z-z<.5){wasmCurrent=false;return refitRegion(0,x,y,z,X,Y,Z)}
      }
    }
    if(refitWasm())return
    wasmCurrent=false
    wasmBoundsSynced=false
    for(let node=count-1;node>=0;node--){
      const a=left[node],b=right[node]
      if(a<=0)fitLeaf(node)
      else merge(node,a,b)
    }
  }
  // Local grip trees hold a full-size copy of the skin positions but
  // only reference a bounded patch of vertices. Copying the whole
  // buffer in and rescanning it against previous on every evaluate
  // costs more than the local queries themselves, so update only the
  // referenced vertex offsets from the live source buffer and derive
  // the changed box from those offsets alone. Bounds stay identical:
  // every triangle corner is in offsets, and the region/full choice
  // uses the same previous-coordinate box refit() computes.
  function refitFrom(source,offsets){
    wasmPrevCurrent=false
    let x=Infinity,y=x,z=x,X=-x,Y=-x,Z=-x
    for(let j=0;j<offsets.length;j++){
      const k=offsets[j]
      if(previous&&!(previous[k]===source[k]&&previous[k+1]===source[k+1]&&previous[k+2]===source[k+2])){
        const a=Math.fround(previous[k]),b=Math.fround(previous[k+1]),c=Math.fround(previous[k+2])
        x=min(x,a);y=min(y,b);z=min(z,c)
        X=max(X,a);Y=max(Y,b);Z=max(Z,c)
      }
      p[k]=source[k];p[k+1]=source[k+1];p[k+2]=source[k+2]
      if(previous){previous[k]=source[k];previous[k+1]=source[k+1];previous[k+2]=source[k+2]}
    }
    if(previous&&x===Infinity&&wasmCurrent)return
    // Local grip trees never reach the wide refit, so closest()/sweep()
    // stayed on JS for every stitch. Scatter only the referenced
    // offsets into the resident WASM positions (the loop above already
    // touched exactly those), refit the small tree there and copy its
    // bounds back; queries then run in WASM like on the wide skin tree.
    // Unreferenced WASM positions stay stale but no leaf or face of
    // this tree reads them. Small trees and the time until the kernels
    // load keep the JS region refit below.
    if(count>=256){
      const api=kernels()
      if(api?.bvh_refit){
        ensureRefitBuf(api)
        const wp=f32(refitBuf.pp,p.length)
        for(let j=0;j<offsets.length;j++){
          const k=offsets[j]
          wp[k]=source[k];wp[k+1]=source[k+1];wp[k+2]=source[k+2]
        }
        api.bvh_refit(refitBuf.pp,refitBuf.lop,refitBuf.lsp,refitBuf.lip,
          refitBuf.lp,refitBuf.rp,refitBuf.bp,count)
        bounds.set(f32(refitBuf.bp,6*count))
        wasmCurrent=!!api.bvh_closest
        wasmBoundsSynced=true
        return
      }
    }
    if(previous&&x===Infinity)return
    if(previous&&X-x<.5&&Y-y<.5&&Z-z<.5){wasmCurrent=false;wasmBoundsSynced=false;return refitRegion(0,x,y,z,X,Y,Z)}
    if(refitWasm())return
    wasmCurrent=false
    for(let node=count-1;node>=0;node--){
      const a=left[node],b=right[node]
      if(a<=0)fitLeaf(node)
      else merge(node,a,b)
    }
  }
  function distance(node,x,y,z){
    const i=node*6
    const u=max(0,bounds[i]-x,x-bounds[i+3])
    const v=max(0,bounds[i+1]-y,y-bounds[i+4])
    const w=max(0,bounds[i+2]-z,z-bounds[i+5])
    return u*u+v*v+w*w
  }
  // Barycentric closest point, including the three edge and corner regions.
  function closest(x,y,z,limit,exclude){
    // Rust/WASM bvh_closest (rust-kernels): identical traversal, f64
    // arithmetic and shared-edge tie-breaking to the JS loop below, on
    // the positions/bounds the last wide refit left in WASM memory.
    // Excluded-vertex queries and frames refitted only in JS (small
    // tree, kernels still loading) stay on the JS loop.
    if(wasmCurrent&&!exclude){
      const api=kernels(),buf=refitBuf
      const face=api.bvh_closest(buf.pp,buf.bp,buf.lp,buf.rp,buf.op,buf.ip,
        x,y,z,limit,buf.outp)
      tree.face=face
      if(face===-1)return false
      if(!buf.outView||buf.outView.buffer!==api.memory.buffer)
        buf.outView=new Float64Array(api.memory.buffer,buf.outp,8)
      const o=buf.outView
      tree.u=o[0];tree.v=o[1]
      tree.nx=o[2];tree.ny=o[3];tree.nz=o[4]
      tree.dx=o[5];tree.dy=o[6];tree.dz=o[7]
      return true
    }
    let best=limit*limit,top=1
    stack[0]=0;distances[0]=distance(0,x,y,z)
    tree.face=-1
    // Descend the nearer branch directly. Keep the other bound at full
    // precision so a shared edge still resolves to the same triangle.
    search:while(top){
      let node=stack[--top]
      if(distances[top]>=best)continue
      let a=left[node],b=right[node]
      while(a>0){
        const da=distance(a,x,y,z),db=distance(b,x,y,z)
        if(da<db){
          if(da>=best)continue search
          if(db<best){stack[top]=b;distances[top++]=db}
          node=a
        }else{
          if(db>=best)continue search
          if(da<best){stack[top]=a;distances[top++]=da}
          node=b
        }
        a=left[node];b=right[node]
      }
      for(let i=-a;i<b;i++){
        const f=order[i]
        const ia=t[f],ib=t[f+1],ic=t[f+2]
        if(exclude&&(exclude.has(ia)||exclude.has(ib)||exclude.has(ic)))continue
        const j=3*ia,k=3*ib,l=3*ic
        const ax=p[j],ay=p[j+1],az=p[j+2]
        const bx=p[k]-ax,by=p[k+1]-ay,bz=p[k+2]-az
        const cx=p[l]-ax,cy=p[l+1]-ay,cz=p[l+2]-az
        const rx=x-ax,ry=y-ay,rz=z-az
        const d1=bx*rx+by*ry+bz*rz,d2=cx*rx+cy*ry+cz*rz
        const bb=bx*bx+by*by+bz*bz,bc=bx*cx+by*cy+bz*cz,cc=cx*cx+cy*cy+cz*cz
        const d3=d1-bb,d4=d2-bc,d5=d1-bc,d6=d2-cc
        const A=d3*d6-d5*d4,B=d5*d2-d1*d6,C=d1*d4-d3*d2
        let u,v
        if(d1<=0&&d2<=0){u=0;v=0}
        else if(d3>=0&&d4<=d3){u=1;v=0}
        else if(d6>=0&&d5<=d6){u=0;v=1}
        else if(C<=0&&d1>=0&&d3<=0){u=d1/(bb||1);v=0}
        else if(B<=0&&d2>=0&&d6<=0){u=0;v=d2/(cc||1)}
        else if(A<=0&&d4>=d3&&d5>=d6){v=(d4-d3)/((d4-d3)+(d5-d6)||1);u=1-v}
        else {const inv=1/(A+B+C||1);u=B*inv;v=C*inv}
        const X=rx-bx*u-cx*v,Y=ry-by*u-cy*v,Z=rz-bz*u-cz*v
        const dd=X*X+Y*Y+Z*Z
        if(dd>=best)continue
        const nx=by*cz-bz*cy,ny=bz*cx-bx*cz,nz=bx*cy-by*cx
        const len=sqrt(nx*nx+ny*ny+nz*nz)
        if(len<1e-14)continue
        best=dd;tree.face=f;tree.u=u;tree.v=v
        tree.nx=nx/len;tree.ny=ny/len;tree.nz=nz/len
        tree.dx=X;tree.dy=Y;tree.dz=Z
      }
    }
    return tree.face!==-1
  }
  // Sweep a stitch from its fitted position through (dx,dy,dz). An entry
  // face stops the motion even if the endpoint has already passed right
  // through a thin limb. Ignore exits through the stitch's own support.
  function sweep(x,y,z,dx,dy,dz,margin,supportNormal){
    // Rust/WASM bvh_sweep (rust-kernels): identical pruning, f64 face
    // math and early exit to the JS loop below, on the positions and
    // bounds the last WASM refit left resident. Frames refitted only
    // in JS (small patch, small tree, kernels still loading) keep JS.
    if(wasmCurrent){
      const api=kernels(),buf=refitBuf
      if(api?.bvh_sweep){
        const travel=api.bvh_sweep(buf.pp,buf.bp,buf.lp,buf.rp,buf.op,buf.ip,
          x,y,z,dx,dy,dz,margin,
          supportNormal?supportNormal.x:0,supportNormal?supportNormal.y:0,
          supportNormal?supportNormal.z:0,supportNormal?1:0,buf.outp)
        if(!buf.outView||buf.outView.buffer!==api.memory.buffer)
          buf.outView=new Float64Array(api.memory.buffer,buf.outp,8)
        tree.slide=buf.outView[0]
        return travel
      }
    }
    tree.slide=0
    const x0=x+min(0,dx),x1=x+max(0,dx),y0=y+min(0,dy),y1=y+max(0,dy),z0=z+min(0,dz),z1=z+max(0,dz)
    let top=1,travel=1
    stack[0]=0
    const idx=dx?1/dx:0,idy=dy?1/dy:0,idz=dz?1/dz:0
    // With at most one motion component the AABB test above already
    // decides segment/box overlap, so the slab test would be pure cost.
    const slab=(dx?1:0)+(dy?1:0)+(dz?1:0)>1
    while(top){
      const node=stack[--top],off=6*node
      if(x1<bounds[off]||y1<bounds[off+1]||z1<bounds[off+2]||
        x0>bounds[off+3]||y0>bounds[off+4]||z0>bounds[off+5])continue
      if(slab){
        // Exact segment/box slab test: a hit point lies on the segment
        // (plane/inward in [0,1]) and inside the node box, so a segment
        // missing the box cannot hit any face in it. The segment AABB
        // alone keeps many diagonal-motion nodes that this prunes.
        let tmin=0,tmax=1
        if(dx){let ta=(bounds[off]-x)*idx,tb=(bounds[off+3]-x)*idx
          if(ta>tb){const t=ta;ta=tb;tb=t}
          if(ta>tmin)tmin=ta;if(tb<tmax)tmax=tb}
        else if(x<bounds[off]||x>bounds[off+3])continue
        if(dy){let ta=(bounds[off+1]-y)*idy,tb=(bounds[off+4]-y)*idy
          if(ta>tb){const t=ta;ta=tb;tb=t}
          if(ta>tmin)tmin=ta;if(tb<tmax)tmax=tb}
        else if(y<bounds[off+1]||y>bounds[off+4])continue
        if(dz){let ta=(bounds[off+2]-z)*idz,tb=(bounds[off+5]-z)*idz
          if(ta>tb){const t=ta;ta=tb;tb=t}
          if(ta>tmin)tmin=ta;if(tb<tmax)tmax=tb}
        else if(z<bounds[off+2]||z>bounds[off+5])continue
        if(tmin>tmax+1e-9)continue
      }
      const a=left[node],b=right[node]
      if(a>0){stack[top++]=a;stack[top++]=b;continue}
      for(let i=-a;i<b;i++){
        const f=order[i],j=3*t[f],k=3*t[f+1],l=3*t[f+2]
        const bx=p[k]-p[j],by=p[k+1]-p[j+1],bz=p[k+2]-p[j+2]
        const cx=p[l]-p[j],cy=p[l+1]-p[j+1],cz=p[l+2]-p[j+2]
        const nx=by*cz-bz*cy,ny=bz*cx-bx*cz,nz=bx*cy-by*cx
        const inward=-(nx*dx+ny*dy+nz*dz)
        if(inward<=1e-15)continue
        const rx=x-p[j],ry=y-p[j+1],rz=z-p[j+2]
        const plane=rx*nx+ry*ny+rz*nz
        if(plane<0||plane>inward)continue
        const u=rx*(dy*cz-dz*cy)+ry*(dz*cx-dx*cz)+rz*(dx*cy-dy*cx)
        if(u<0||u>inward)continue
        const v=dx*(ry*bz-rz*by)+dy*(rz*bx-rx*bz)+dz*(rx*by-ry*bx)
        if(v<0||u+v>inward)continue
        const length=sqrt(nx*nx+ny*ny+nz*nz)
        if(supportNormal){
          // A stitch sliding over the same curved surface can cross an
          // adjacent face. Compute the lift needed for this trajectory
          // to clear its plane. Opposing faces still stop the sweep.
          const along=nx*supportNormal.x+ny*supportNormal.y+nz*supportNormal.z
          if(along>.75*length){
            tree.slide=max(tree.slide,(inward-plane+margin*length)/along)
            continue
          }
        }
        travel=min(travel,(plane-margin*length)/inward)
        if(travel<=0)return 0
      }
    }
    return travel
  }
  // One full upload for a freshly built local tree, so its first
  // resolveClearance already queries in WASM; later frames scatter
  // only the referenced offsets through refitFrom().
  function syncWasm(){
    if(count<256)return
    const api=kernels()
    if(!api?.bvh_refit)return
    ensureRefitBuf(api)
    f32(refitBuf.pp,p.length).set(p)
    api.bvh_refit(refitBuf.pp,refitBuf.lop,refitBuf.lsp,refitBuf.lip,
      refitBuf.lp,refitBuf.rp,refitBuf.bp,count)
    bounds.set(f32(refitBuf.bp,6*count))
    wasmCurrent=!!api.bvh_closest
    wasmBoundsSynced=true
  }
  tree={refit,refitFrom,closest,sweep,syncWasm,positions:p,triangles:t,count:t.length}
  trees.set(surface,tree)
  return tree
}

// Reuse the same refitted lower-layer BVH for the display pass.
export function layerTree(cloth){return treeFor(cloth)}

const skinCache=new WeakMap()
// Call this once after posing the avatar. Reuse the resulting collider list
// across garments or steps until the next pose. No body buffer is modified.
export function bodyColliders(body,frame){
  const r=frame?.refinement
  const positions=r?.positions??frame?.positions,indices=r?.triangles??body?.triangles
  if(!positions||!indices?.length)return []
  // Once per posed frame is enough: when the positions buffer carries
  // a pose version (body/frame-version.js) and the tree was already
  // refitted at that version, repeat lookups from other garments skip
  // the unchanged-vertex scan in refit(). Refinement patches and
  // unregistered buffers keep the scan, which detects any rewrite.
  const version=r?undefined:positionsVersion(positions)
  let mesh=skinCache.get(body)
  if(!mesh||mesh.positions!==positions||mesh.indices!==indices){
    mesh={positions,indices,skin:true,version}
    mesh.tree=treeFor(mesh)
    skinCache.set(body,mesh)
  }else if(version===undefined||mesh.version!==version){
    mesh.tree.refit()
    mesh.version=version
  }
  return [mesh]
}

// A grip only touches a bounded part of a posed body. If no other garment
// already needs a full skin tree, keep the same triangle queries local.
// Reserve room both for moving the query and for skin moving into it.
const localSkins=new WeakMap()
const drift=.015
function stillOutside(p,last,{min:lo,max:hi}){
  if(p.length!==last.vertexCount*3)return false
  // Every excluded triangle had all three corners beyond a common plane.
  // Only recheck that plane. Moving an arm needn't rebuild a calf collider.
  // The per-plane offset lists keep each recheck a single-coordinate
  // scan instead of walking every skin vertex against a mask byte on
  // every evaluate; the predicates are the same ones the mask encoded.
  const lists=last.planeLists
  let a=lists[0];for(let j=0;j<a.length;j++)if(p[a[j]]>=lo.y)return false
  a=lists[1];for(let j=0;j<a.length;j++)if(p[a[j]]<=hi.y)return false
  a=lists[2];for(let j=0;j<a.length;j++)if(p[a[j]]>=lo.x)return false
  a=lists[3];for(let j=0;j<a.length;j++)if(p[a[j]]<=hi.x)return false
  a=lists[4];for(let j=0;j<a.length;j++)if(p[a[j]]>=lo.z)return false
  a=lists[5];for(let j=0;j<a.length;j++)if(p[a[j]]<=hi.z)return false
  return true
}
export function releaseGripCollider(owner){localSkins.delete(owner)}
export function gripCollider(body,frame,box,owner=body){
  const p=(frame.refinement??frame).positions,t=frame.refinement?.triangles??body.triangles
  if(!t?.length)return
  const shared=skinCache.get(body)
  if(shared?.indices===t&&shared.positions===p){
    const version=frame.refinement?undefined:positionsVersion(p)
    if(version===undefined||shared.version!==version){
      shared.tree.refit()
      shared.version=version
    }
    return shared.tree
  }
  const last=localSkins.get(owner)
  if(last?.index===t&&last.bounds.containsBox(box)&&stillOutside(p,last,box)){
    // The first contact can switch from authored to dynamics buffers
    // without changing the topology or invalidating the neighbourhood.
    // Only the patch vertices the local tree references are copied in.
    last.tree?.refitFrom(p,last.localOffsets)
    return last.tree
  }
  const bounds=box.clone().expandByScalar(drift)
  const {min:lo,max:hi}=bounds.clone().expandByScalar(drift)
  const ids=[],planes=new Uint8Array(p.length/3)
  for(let j=0;j<t.length;j+=3){
    const a=3*t[j],b=3*t[j+1],c=3*t[j+2]
    const plane=max(p[a+1],p[b+1],p[c+1])<lo.y?1:min(p[a+1],p[b+1],p[c+1])>hi.y?2:
      max(p[a],p[b],p[c])<lo.x?4:min(p[a],p[b],p[c])>hi.x?8:
      max(p[a+2],p[b+2],p[c+2])<lo.z?16:min(p[a+2],p[b+2],p[c+2])>hi.z?32:0
    if(!plane)ids.push(t[j],t[j+1],t[j+2])
    else{
      planes[t[j]]|=plane;planes[t[j+1]]|=plane;planes[t[j+2]]|=plane
    }
  }
  const planeLists=[[],[],[],[],[],[]]
  for(let i=0;i<planes.length;i++){
    const mask=planes[i]
    if(!mask)continue
    if(mask&1)planeLists[0].push(3*i+1)
    if(mask&2)planeLists[1].push(3*i+1)
    if(mask&4)planeLists[2].push(3*i)
    if(mask&8)planeLists[3].push(3*i)
    if(mask&16)planeLists[4].push(3*i+2)
    if(mask&32)planeLists[5].push(3*i+2)
  }
  const seen=new Uint8Array(p.length/3),localList=[]
  for(const v of ids)if(!seen[v]){seen[v]=1;localList.push(3*v)}
  const mesh={bounds,vertexCount:p.length/3,
    planeLists:planeLists.map(list=>Uint32Array.from(list)),
    localOffsets:Uint32Array.from(localList),
    index:t,positions:p.slice(),indices:Uint32Array.from(ids),skin:true}
  if(ids.length){mesh.tree=treeFor(mesh);mesh.tree.syncWasm()}
  localSkins.set(owner,mesh)
  return mesh.tree
}
