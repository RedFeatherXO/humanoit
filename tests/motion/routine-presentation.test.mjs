import test from 'node:test'
import assert from 'node:assert/strict'
import {BufferGeometry,Float32BufferAttribute,Mesh,Raycaster,Sphere,Vector3} from 'three'
import {isDynamicFrame,updateBodyBounds} from '../../src/studio/figure.js'
import {updateFloorShadow} from '../../src/studio/stage.js'

const live={routinePreview:true,hairPlayback:true}
const exact={preview:{group:{}}}

test('only routine and decoded frames opt into shared playback shading and orbit handling',()=>{
  assert.ok(isDynamicFrame(live))
  assert.ok(isDynamicFrame(exact))
  for(const frame of [undefined,{}, {stance:1},{hairPlayback:true},{loadPreview:true},{footPressure:[1]}])
    assert.equal(isDynamicFrame(frame),false)
})

test('floor shadow cadence continues across handoff and resets on ordinary edits and visibility changes',()=>{
  const geometry={},calls=[]
  const floor={floor:{visible:true},refresh:g=>calls.push(g)}
  let last=0
  function draw(frame,now){last=updateFloorShadow(floor,geometry,frame,last,now)}
  draw(live,10)
  draw(live,50)
  draw(exact,109)
  assert.deepEqual(calls,[geometry])
  draw(exact,110)
  draw(exact,150)
  assert.equal(calls.length,2)
  draw({loadPreview:true},153)
  draw({hairPlayback:true},155)
  draw(live,158)
  assert.equal(calls.length,5)
  floor.floor.visible=false
  draw(live,160)
  assert.equal(last,0)
  assert.equal(calls.length,5)
  floor.floor.visible=true
  draw(live,162)
  assert.equal(calls.length,6)
})

test('the live body retains tight Three bounds and picking, the exact player retains its box sphere',()=>{
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new Float32BufferAttribute([-1,0,0,1,0,0,0,2,0,0,-.6,0],3))
  geometry.setIndex([0,1,2,0,3,1])
  const reference=geometry.clone()
  const mesh=new Mesh(geometry)
  const pick=new Raycaster(new Vector3(0,.5,1),new Vector3(0,0,-1))
  for(const height of [2,1.7,2.45]){
    for(const g of [geometry,reference])g.attributes.position.setY(2,height)
    reference.computeBoundingBox()
    reference.computeBoundingSphere()
    updateBodyBounds(geometry,live)
    assert.deepEqual(geometry.boundingBox,reference.boundingBox)
    assert.deepEqual(geometry.boundingSphere,reference.boundingSphere)
    assert.equal(pick.intersectObject(mesh).length,1)
    updateBodyBounds(geometry,exact)
    assert.deepEqual(geometry.boundingSphere,reference.boundingBox.getBoundingSphere(new Sphere()))
    assert.ok(geometry.boundingSphere.radius>reference.boundingSphere.radius)
    updateBodyBounds(geometry,{footPressure:[1]})
    assert.deepEqual(geometry.boundingSphere,reference.boundingSphere)
  }
  mesh.material.dispose()
  geometry.dispose()
  reference.dispose()
})

test('body bounds match Three exactly at body size, morphs keep the Three path',()=>{
  // Deterministic pseudo-random body-sized positions (synthetic fixture).
  const n=90000,p=new Float32Array(n*3)
  let s=42
  const rnd=()=>(s=(s*1103515245+12345)&0x7fffffff)/0x7fffffff
  for(let i=0;i<n;i++){p[i*3]=rnd()*.6-.3;p[i*3+1]=rnd()*1.75;p[i*3+2]=rnd()*.4-.2}
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new Float32BufferAttribute(p,3))
  const reference=geometry.clone()
  reference.computeBoundingBox()
  reference.computeBoundingSphere()
  for(const frame of [{},{routinePreview:true}]){
    updateBodyBounds(geometry,frame)
    assert.deepEqual(geometry.boundingBox,reference.boundingBox)
    assert.deepEqual(geometry.boundingSphere,reference.boundingSphere)
  }
  updateBodyBounds(geometry,exact)
  assert.deepEqual(geometry.boundingBox,reference.boundingBox)
  assert.deepEqual(geometry.boundingSphere,reference.boundingBox.getBoundingSphere(new Sphere()))
  updateBodyBounds(geometry,{},true)
  assert.deepEqual(geometry.boundingSphere,reference.boundingBox.getBoundingSphere(new Sphere()))
  // A morph target outside the base box must widen the bounds (Three path).
  const morph=new Float32Array(p)
  morph[0]=5
  geometry.morphAttributes.position=[new Float32BufferAttribute(morph,3)]
  reference.morphAttributes.position=[new Float32BufferAttribute(morph,3)]
  reference.computeBoundingBox()
  reference.computeBoundingSphere()
  updateBodyBounds(geometry,{})
  assert.deepEqual(geometry.boundingBox,reference.boundingBox)
  assert.deepEqual(geometry.boundingSphere,reference.boundingSphere)
  geometry.dispose()
  reference.dispose()
})
