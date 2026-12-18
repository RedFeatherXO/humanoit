import test from 'node:test'
import assert from 'node:assert/strict'
import {PlaneGeometry} from 'three'
import {buildPatches} from '../../src/clothing/preview-patches.js'
import {choosePatch} from '../../src/clothing/preview-geometry.js'
import {frameBudget,pressureController,previewScale,reflectPrograms} from '../../src/studio/frame-budget.js'
import {tearMip} from '../../src/clothing/tear-mip.js'
import {spanBudget,strandScale,sameScale,movingBudget} from '../../src/hair-studio/strand-budget.js'
import {envelope} from '../../src/motion/preview-bounds.js'

test('a material split preserves both sides of its boundary across refinement',async()=>{
  const panel=new PlaneGeometry(1,1,32,64)
  const {position,normal,uv}=panel.attributes
  const count=panel.index.count/2
  const groups=[{start:0,count,materialIndex:0},{start:count,count,materialIndex:1}]
  const original=panel.index.array.slice()
  const patches=await buildPatches({indices:panel.index.array,positions:position.array,normals:normal.array,uv:uv.array,groups})
  assert.deepEqual(panel.index.array,original)
  assert.equal(patches.length,2)
  for(const p of patches){
    assert.ok(p.levels.length)
    for(const {list} of p.levels){
      assert.ok(list.length<p.count)
      const kept=new Set(list)
      for(let i=32*33;i<33*33;i++)assert.ok(kept.has(i))
    }
    assert.equal(choosePatch(p,1e6,.38),-1)
    assert.ok(choosePatch(p,100,.38)>=0)
  }
  panel.dispose()
})

test('patch refinement has a stable band and a hard upper limit',()=>{
  const p={levels:[{error:.001}],level:-1}
  assert.equal(choosePatch(p,350,.38),-1)
  p.level=choosePatch(p,300,.38)
  assert.equal(p.level,0)
  assert.equal(choosePatch(p,350,.38),0)
  assert.equal(choosePatch(p,390,.38),-1)
})

test('only sustained work changes the budget, and quiet frames recover it',()=>{
  const c=pressureController()
  // Start reduced and earn full quality instead of paying full price
  // for the first frame to learn the device is slow.
  assert.equal(c.sample(25,2,false),2)
  for(let i=0;i<120;i++)c.sample(1,null,false)
  assert.equal(c.sample(1,null,false),0)
  for(let i=0;i<12;i++)c.sample(1,20,false)
  assert.equal(c.sample(1,20,false),3)
  for(let i=0;i<180;i++)c.sample(2,4,false)
  assert.equal(c.sample(1,6,false),0)
})

test('sparse timer and fence observations survive fast intervening submissions',()=>{
  for(const timer of [true,false]){
    let slow=true
    const gl={
      getExtension:()=>timer?{}:null,
      getParameter:()=>false,getQuery:()=>null,
      createQuery:()=>({}),beginQuery(){},endQuery(){},deleteQuery(){},
      QUERY_RESULT_AVAILABLE:1,QUERY_RESULT:2,
      getQueryParameter:(_,what)=>what===1?true:(slow?30000000:3000000),
      fenceSync:()=>({}),deleteSync(){},UNSIGNALED:1,getSyncParameter:()=>slow?1:0
    }
    const stats={},budget=frameBudget({getContext:()=>gl},stats)
    function tick(){
      stats.cpuMs=2
      const level=budget.begin()
      budget.end(performance.now())
      return level
    }
    try{
      for(let i=0;i<40;i++)tick()
      // Timer observations reach the final reduction; fence-only
      // observations still raise pressure despite fast submissions.
      assert.ok(tick()>=3)
      slow=false
      for(let i=0;i<600;i++)tick()
      assert.equal(tick(),0)
    }finally{budget.dispose()}
  }
})

test('an unsignaled fence proves GPU time submission time hides',()=>{
  const c=pressureController()
  // Fast submission, no timer result, but the fence was still
  // unsignaled 2 s later: that frame blocked the GPU for seconds.
  assert.equal(c.sample(2,null,true,2000),4)
  const d=pressureController()
  assert.equal(d.sample(2,null,true,60),3)
  // A signaled fence with fast frames still earns quality back.
  for(let i=0;i<240;i++)c.sample(2,3,false)
  assert.equal(c.sample(1,6,false),0)
})

test('busy reports an unfinished GPU frame for refinement steps',()=>{
  let signaled=false
  const gl={getExtension:()=>null,getParameter:()=>false,getQuery:()=>null,
    createQuery:()=>({}),beginQuery(){},endQuery(){},deleteQuery(){},
    QUERY_RESULT_AVAILABLE:1,QUERY_RESULT:2,getQueryParameter:()=>true,
    fenceSync:()=>({}),deleteSync(){},UNSIGNALED:1,
    getSyncParameter:()=>signaled?0:1}
  const stats={},budget=frameBudget({getContext:()=>gl},stats)
  try{
    assert.equal(budget.busy(),false)
    budget.begin();budget.end(performance.now())
    assert.equal(budget.busy(),true)
    budget.mark()
    assert.equal(budget.busy(),true)
    signaled=true
    assert.equal(budget.busy(),false)
    budget.begin()
    assert.equal(stats.late,false)
  }finally{budget.dispose()}
})

test('settled only proves a fenced frame that actually finished',()=>{
  let signaled=false
  const gl={getExtension:()=>null,getParameter:()=>false,getQuery:()=>null,
    createQuery:()=>({}),beginQuery(){},endQuery(){},deleteQuery(){},
    QUERY_RESULT_AVAILABLE:1,QUERY_RESULT:2,getQueryParameter:()=>true,
    fenceSync:()=>({}),deleteSync(){},UNSIGNALED:1,
    getSyncParameter:()=>signaled?0:1}
  const stats={},budget=frameBudget({getContext:()=>gl},stats)
  try{
    // Nothing submitted yet is not proof the device is fast.
    assert.equal(budget.settled(),false)
    budget.begin();budget.end(performance.now())
    assert.equal(budget.settled(),false)
    signaled=true
    assert.equal(budget.settled(),true)
  }finally{budget.dispose()}
  // Without fence support, callers fall back to their CPU gates.
  // A refinement paint that blocked for seconds teaches the controller
  // even though the reduced submission before it was cheap.
  assert.equal(budget.note(10000),4)
  const bare={...gl,fenceSync:undefined}
  const fallback=frameBudget({getContext:()=>bare},{})
  try{assert.equal(fallback.settled(),true)}finally{fallback.dispose()}
})

test('the tear mip filters each layer in isolation and stops on release',async()=>{
  const pixels=Uint8Array.from({length:32},(_,i)=>i)
  assert.deepEqual(await tearMip(pixels,2),Uint8Array.of(6,7,8,9,22,23,24,25))
  assert.equal(await tearMip(pixels,2,()=>false),null)
})

test('zoom allocates more hair spans without changing the address limit',()=>{
  for(const moving of [true,false]){
    const budget=px=>spanBudget(strandScale(px),moving)
    assert.ok(budget(700)<budget(1200))
    assert.ok(budget(30000)<=movingBudget)
  }
  assert.ok(sameScale(.95,1))
  assert.ok(!sameScale(.8,1))
})

test('motion bounds enclose all interpolated points even as extrema exchange sides',()=>{
  const a=Float32Array.of(-4,-3,1,2,4,-5),b=Float32Array.of(6,8,0,-3,1,5)
  for(const t of [0,.32,.5,.7,1]){
    const bounds=envelope(a,b,t)
    a.forEach((v,i)=>{
      const x=v+t*(b[i]-v)
      assert.ok(bounds[i%3]<=x&&bounds[3+i%3]>=x)
    })
  }
})

test('only sustained GPU overload can use the final HiDPI reduction',()=>{
  const c=pressureController()
  for(let i=0;i<60;i++)c.sample(20,null,false)
  assert.equal(c.sample(20,null,false),3)
  for(let i=0;i<8;i++)c.sample(2,20,false)
  assert.equal(c.sample(2,20,false),4)
  for(let i=0;i<240;i++)c.sample(2,3,false)
  assert.equal(c.sample(2,6,false),0)
})

test('a frame blocking for seconds reaches the final reduction at once',()=>{
  const c=pressureController()
  // Software rasterizers may never report a GPU timer result; the
  // blocking submission itself is the evidence.
  assert.equal(c.sample(20000,null,false),4)
  for(let i=0;i<240;i++)c.sample(2,3,false)
  assert.equal(c.sample(2,6,false),0)
})

test('camera-only indices are restored after each group and never used for shadows or stills',async t=>{
  const {Scene,Mesh,MeshBasicMaterial,PerspectiveCamera}=await import('three')
  const {previewSurfaceMesh,previewGeometry}=await import('../../src/clothing/preview-geometry.js')
  const panel=new PlaneGeometry(1,1,32,64),count=panel.index.count/2
  const material=new MeshBasicMaterial()
  panel.addGroup(0,count,0)
  panel.addGroup(count,count,1)
  const mesh=new Mesh(panel,[material,material]),scene=new Scene()
  scene.add(mesh)
  const full=panel.index.array
  const camera=new PerspectiveCamera(60,1,.01,30)
  camera.position.z=3
  camera.updateMatrixWorld()
  camera.userData.studioViewport=true
  const previous={Worker:globalThis.Worker,requestAnimationFrame:globalThis.requestAnimationFrame,cancelAnimationFrame:globalThis.cancelAnimationFrame}
  let worker
  globalThis.Worker=class{
    constructor(){worker=this}
    postMessage(msg){this.message=structuredClone(msg)}
    terminate(){this.closed=true}
  }
  globalThis.requestAnimationFrame=()=>1
  globalThis.cancelAnimationFrame=()=>{}
  t.after(()=>{for(const [key,value] of Object.entries(previous))if(value===undefined)delete globalThis[key];else globalThis[key]=value})
  previewSurfaceMesh(mesh)
  const detail=previewGeometry(()=>{})
  const renderer={getCurrentViewport:v=>v.set(0,0,960,1080)}
  const prepare=()=>detail.prepare(renderer,scene,camera)
  prepare()
  worker.onmessage({data:{patches:await buildPatches(worker.message)}})
  prepare()
  assert.ok(detail.stats.selected>0&&detail.stats.selected<detail.stats.master)
  const master=panel.index
  let compact
  const draw=(expected,empty=false)=>{
    for(const group of panel.groups){
      const args=[renderer,scene,camera,panel,material,group]
      mesh.onBeforeRender(...args)
      assert.equal(panel.index.array===full,expected)
      if(!expected)compact??=panel.index
      assert.equal(panel.index,expected?master:compact)
      if(empty)assert.equal(group.count,0)
      else assert.ok(expected?group.count===count:group.count<count)
      mesh.onAfterRender(...args)
      assert.equal(panel.index.array,full)
      assert.equal(group.count,count)
    }
  }
  draw(false)
  const version=compact.version
  mesh.onBeforeShadow()
  assert.equal(panel.index.array,full)
  prepare()
  draw(false)
  assert.equal(compact.version,version)
  assert.equal(master.version,0)
  camera.userData.studioViewport=false
  draw(true)
  camera.userData.studioViewport=true
  mesh.position.x=30
  mesh.updateMatrixWorld()
  prepare()
  draw(false,true)
  panel.attributes.position.needsUpdate=true
  prepare()
  draw(true)
  const attributes=Object.keys(panel.attributes)
  let released
  panel.addEventListener('dispose',()=>{released=[panel.index,...Object.values(panel.attributes)]})
  panel.dispose()
  assert.ok(released.includes(compact)&&released.includes(master))
  assert.deepEqual(Object.keys(panel.attributes),attributes)
  material.dispose()
  detail.dispose()
  assert.equal(detail.stats.bytes,0)
  assert.ok(worker.closed)
})

test('mild pressure actually reduces the frame at pixel ratio 1',()=>{
  // The CSS-resolution floor exists for HiDPI displays. At pixel
  // ratio 1 it used to pin pressure 1/2 to scale 1, so the reduced
  // starting pressure paid a full-resolution first frame.
  assert.equal(previewScale(0,false,1),1)
  assert.equal(previewScale(1,false,1),.75)
  assert.equal(previewScale(2,false,1),.6)
  assert.equal(previewScale(3,false,1),.45)
  assert.equal(previewScale(4,false,1),.3)
  assert.equal(previewScale(0,true,1),.3)
  // HiDPI keeps mild reductions at CSS resolution, severe ones go below.
  assert.equal(previewScale(1,false,1.5),.75)
  assert.equal(previewScale(2,false,1.5),1/1.5)
  assert.equal(previewScale(3,false,1.5),.45)
  assert.equal(previewScale(4,false,2),.3)
})

test('ordinary 10ms frames earn full quality back',()=>{
  const c=pressureController()
  let p=2
  for(let i=0;i<100;i++)p=c.sample(10,10,null)
  assert.equal(p,0)
})


test('program reflection is chunked, polls parallel compile, and cancels',async()=>{
  const order=[]
  const program=(name,readyAfter=0)=>{
    let polls=0
    return {isReady:()=>++polls>readyAfter,
      getUniforms:()=>order.push(name)}
  }
  // Without parallel compile each program still gets its own macrotask.
  const gate=reflectPrograms([program('a'),program('b'),program('c')])
  assert.deepEqual(order,[])
  assert.equal(await gate.done,true)
  assert.deepEqual(order,['a','b','c'])
  // With it, reflection waits for readiness instead of blocking.
  order.length=0
  assert.equal(await reflectPrograms([program('slow',3)],{parallel:true}).done,true)
  assert.deepEqual(order,['slow'])
  // A still/export cancelling the warm-up resolves false, no reflection.
  order.length=0
  const cancelled=reflectPrograms([program('x'),program('y')])
  cancelled.cancel()
  assert.equal(await cancelled.done,false)
  assert.deepEqual(order,[])
})
