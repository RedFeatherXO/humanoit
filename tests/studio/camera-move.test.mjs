import test from 'node:test'
import assert from 'node:assert/strict'
import {Box3,PerspectiveCamera,Vector3} from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {cameraTools} from '../../src/studio/view.js'

test('an animated camera move does not render the unchanged starting frame',t=>{
  let renders=0,frame=null
  globalThis.cancelAnimationFrame=()=>{frame=null}
  globalThis.requestAnimationFrame=fn=>{frame=fn;return 1}
  globalThis.matchMedia=()=>({matches:false})
  const camera=new PerspectiveCamera(29,.6,.01,80)
  camera.position.set(0,1,2)
  const orbit=new OrbitControls(camera)
  orbit.target.set(0,1,0)
  const stage={camera,orbit,model:{},render:()=>{renders++},
    figure:{body:{},group:{position:new Vector3()},geometry:{
      boundingBox:new Box3(new Vector3(-.4,0,-.2),new Vector3(.4,1.8,.2))}},
    setCropDepth(depth,gate=0){this.cropDepth=depth;this.cropGate=gate}}
  const view=cameraTools(stage,{clientWidth:920,clientHeight:800})
  t.after(()=>{
    view.dispose()
    delete globalThis.cancelAnimationFrame
    delete globalThis.requestAnimationFrame
    delete globalThis.matchMedia
  })
  // The first tick sits at u=0 with the camera unmoved: no render yet,
  // the animation is only scheduled.
  view.orient('left')
  assert.equal(renders,0)
  assert.ok(frame)
  // A frame arriving after the animation span renders the final framing
  // exactly once.
  const tick=frame;frame=null
  tick(performance.now()+400)
  assert.equal(renders,1)
  assert.equal(frame,null)
  // Unanimated moves still render immediately.
  view.orient('front',false)
  assert.equal(renders,2)
  // Under sustained render pressure an animated move renders only the
  // final framing, deferred one frame, instead of queueing an
  // intermediate scene render per animation tick.
  stage.quality={stats:{pressure:4}}
  view.orient('left')
  assert.equal(renders,2)
  const slowTick=frame;frame=null
  slowTick(performance.now()+16)
  assert.equal(renders,2)
  const finalTick=frame;frame=null
  finalTick(performance.now()+32)
  assert.equal(renders,3)
  assert.equal(frame,null)
})
