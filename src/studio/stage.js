import {tearDetail} from '../clothing/tear-render.js'
import {previewGeometry} from '../clothing/preview-geometry.js'
import * as T from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {createFigure,isDynamicFrame} from './figure.js'
import {studioSeat} from './seat.js'
import {createFloor} from './floor.js'
import {makeLight} from './rig-light.js'
import {keyDiskScale} from './key-disk.js'
import {studioLook} from './fabric.js'
import {createWire} from './wire.js'
import {fitGate,readOptics} from './optics.js'
import {qualityPipeline} from './quality-pipeline.js'

// OrbitControls can move the target without emitting change until it has
// travelled 1 mm. At eye distance that's several pixels in an on-demand view.
class PreviewOrbit extends OrbitControls {
  update(delta){
    const changed=super.update(delta)
    this.previousTarget??=this.target.clone()
    const panned=this.previousTarget.distanceToSquared(this.target)>1e-16
    this.previousTarget.copy(this.target)
    if(panned&&!changed)this.dispatchEvent({type:'change'})
    return changed||panned
  }
}

// The contact shadow takes five passes. Both feet remain planted in the
// standing routines, including the live phase before the bake arrives.
export function updateFloorShadow(floor,geometry,frame,last,now,group){
  if(!floor.floor.visible)return 0
  const playback=frame.blendPreview||isDynamicFrame(frame)
  if(playback&&last&&now-last<100)return last
  floor.refresh(geometry,group,frame.preview)
  return playback?now:0
}

// The viewport, saved thumbnail and opaque captures share the same color.
export function solidBackdrop(look){
  return typeof look.backdrop==='string'&&/^#[\da-f]{6}$/i.test(look.backdrop)?look.backdrop:null
}

export async function createStage(host,body,{panOnDrag=false}={}){
  const scene=new T.Scene()
  let camera=new T.PerspectiveCamera(20,1,.012,80)
  const renderer=new T.WebGLRenderer({antialias:true,alpha:true,powerPreference:'high-performance',preserveDrawingBuffer:true})
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.5))
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap
  renderer.shadowMap.autoUpdate=false
  renderer.setClearColor(0x000000,0)
  const quality=qualityPipeline(renderer)
  const detail=previewGeometry(()=>render())
  quality.stats.geometry=detail.stats
  host.appendChild(renderer.domElement)
  const orbit=new PreviewOrbit(camera,renderer.domElement)
  orbit.minDistance=.11;orbit.maxDistance=15;orbit.maxPolarAngle=Math.PI
  orbit.zoomToCursor=true;orbit.zoomSpeed=.75
  const panSpeed=panOnDrag?1:.76
  orbit.panSpeed=panSpeed;orbit.rotateSpeed=.68
  if(panOnDrag){
    orbit.screenSpacePanning=true
    orbit.mouseButtons.LEFT=T.MOUSE.PAN
    // OrbitControls swaps pan and rotate for Shift/Ctrl/Cmd. Keep those
    // drags panning and preserve Alt orbit when using a hair brush.
    renderer.domElement.addEventListener('pointerdown',e=>{
      if(e.button!==0||e.pointerType==='touch')return
      orbit.mouseButtons.LEFT=e.altKey||e.shiftKey||e.ctrlKey||e.metaKey?T.MOUSE.ROTATE:T.MOUSE.PAN
    },true)
  }
  const light=makeLight(scene),floor=createFloor(renderer,scene,{key:light.key})
  const figure=await createFigure(body),wire=createWire(body,figure.mesh)
  figure.surface.material.addEventListener('bodytexture',()=>render())
  const seat=studioSeat(body)
  scene.add(figure.group,wire.lines,seat.group)
  let state,appearance,ready=false,reference=null,sequence=0
  // Include each temporal quality sample, after camera and skull transforms.
  scene.onBeforeRender=(renderer,scene,camera)=>{
    quality.stats.tearSize=tearDetail(camera,quality.stats.height||renderer.domElement.height,orbit.getDistance())
    detail.prepare(renderer,scene,camera)
    figure.strandShadows?.prepare(renderer,camera)
    reference?.figure.strandShadows?.prepare(renderer,camera)
  }
  scene.onAfterRender=()=>{
    figure.strandShadows?.restore()
    reference?.figure.strandShadows?.restore()
  }
  let baseDistance=5,cameraState,cropDepth=0,cropGate=0,lensFar=camera.far
  const viewport=host.classList.contains('canvas-host')?host.parentElement:null
  const screenX=new T.Vector3()
  const onRender=new Set(),onUpdate=new Set()
  function spacing(){
    const first=figure.geometry.boundingBox,other=reference?.figure.geometry.boundingBox
    if(!other)return 0
    const a=(first.max.x-first.min.x)*.5,b=(other.max.x-other.min.x)*.5
    return Math.max(.76,a+b+.17)*.5
  }
  // Use orbit distance for framing in both projections. OrbitControls zooms
  // by changing camera.zoom, so fold the new scale back into the distance.
  function syncProjection(){
    if(!camera.isOrthographicCamera)return
    const distance=orbit.getDistance()/camera.zoom
    if(camera.zoom!==1){
      camera.position.sub(orbit.target).divideScalar(camera.zoom).add(orbit.target)
      camera.zoom=1
    }
    orbit.minZoom=distance/orbit.maxDistance
    orbit.maxZoom=distance/orbit.minDistance
    const half=distance*Math.tan(camera.fov*Math.PI/360)
    camera.top=half;camera.bottom=-half
    camera.right=half*camera.aspect;camera.left=-camera.right
    camera.updateProjectionMatrix()
  }
  function setProjection(ortho=false){
    if(!!camera.isOrthographicCamera===ortho)return
    const next=ortho?new T.OrthographicCamera(-1,1,1,-1,-10,80):new T.PerspectiveCamera(camera.fov,camera.aspect,.012,80)
    next.fov=camera.fov;next.aspect=camera.aspect
    next.position.copy(camera.position)
    next.quaternion.copy(camera.quaternion)
    next.up.copy(camera.up)
    camera=orbit.object=next
    setOptics(cameraState)
  }
  function setLens(mm){
    setOptics({focal:mm})
  }
  function syncField(){
    const c=readOptics(cameraState,cropGate||camera.aspect||1,body.native?.camera)
    camera.fov=fitGate(c.vfov,camera.aspect,cropGate)
    orbit.minDistance=Math.min(.11,.025/Math.tan(c.vfov*Math.PI/360))
    orbit.maxDistance=Math.max(15,6/Math.tan(c.vfov*Math.PI/360))
    return c
  }
  function setOptics(state){
    cameraState=state
    const previous=camera.fov,c=syncField()
    const factor=Math.tan(previous*Math.PI/360)/Math.tan(camera.fov*Math.PI/360)
    camera.near=camera.isOrthographicCamera?-10:c.near*.01
    // OrbitControls unprojects the far plane for cursor zoom. Keep it finite
    // in double precision while matching infinite depth at GPU float precision.
    lensFar=camera.isOrthographicCamera?1000:c.far?c.far*.01:camera.near*1e9
    camera.far=lensFar
    orbit.zoomSpeed=.75*c.speed;orbit.panSpeed=panSpeed*c.speed;orbit.rotateSpeed=.68*c.speed
    camera.updateProjectionMatrix()
    camera.position.sub(orbit.target).multiplyScalar(factor).add(orbit.target)
    baseDistance*=factor
    orbit.update();render()
  }
  // Opt-in close-up crop. The lens remains unchanged while the back
  // plane follows the subject through a dolly or orbit.
  function setCropDepth(depth,gate=0){
    cropDepth=Number.isFinite(depth)&&depth>0?depth:0
    const next=cropDepth&&Number.isFinite(gate)&&gate>0?gate:0
    if(cropGate!==next){
      cropGate=next
      layoutGate()
      syncField()
      camera.updateProjectionMatrix()
      if(ready)baseDistance=framing()?.d??baseDistance
    }
    syncCrop()
  }
  function syncCrop(){
    const far=cropDepth?Math.max(camera.near+.0001,orbit.getDistance()+cropDepth):lensFar
    if(camera.far!==far){
      camera.far=far
      camera.updateProjectionMatrix()
    }
  }
  let preview=null,orbitFrame=0,lastFloor=0
  function render({studioOnly=false}={}){
    if(!ready)return
    if(orbitFrame){cancelAnimationFrame(orbitFrame);orbitFrame=0}
    syncProjection()
    if(cropDepth)syncCrop()
    camera.updateMatrixWorld()
    if(reference){
      screenX.set(1,0,0).applyQuaternion(camera.quaternion).multiplyScalar(spacing())
      for(const node of [reference.figure.group,reference.floor.floor,reference.wire.lines])node.position.set(screenX.x,node.position.y,screenX.z)
      for(const node of [figure.group,floor.floor,wire.lines])node.position.set(-screenX.x,node.position.y,-screenX.z)
      seat.group.position.x=figure.group.position.x
      renderer.shadowMap.needsUpdate=true
    }
    // Keep the live camera marked for all deferred temporal samples.
    // Stills, board views and library portraits use their full detail.
    const lens=camera
    lens.userData.studioViewport=!studioOnly
    try{
      if(preview&&!studioOnly){quality.cancel();preview()}
      else quality.draw(scene,lens,orbit,appearance,studioOnly)
    }finally{lens.userData.studioViewport=true}
    for(const fn of onRender)fn()
  }
  function padding(){
    if(host.classList.contains('canvas-host'))return Math.min(.845,Math.max(.72,1-48/host.clientHeight))
    return Math.max(.48,Math.min(host.clientWidth<540?.744:.803,1-112/host.clientHeight))
  }
  function framing(){
    const box=figure.geometry.boundingBox
    if(!box)return
    const other=reference?.figure.geometry.boundingBox
    const maxHeight=Math.max(box.max.y,other?.max.y||0)
    const narrow=host.clientWidth<540
    const pad=padding()
    const width=other?spacing()*4.1:(box.max.x-box.min.x)*1.21
    const d=Math.max(maxHeight/pad,width/camera.aspect)/(2*Math.tan(camera.fov*Math.PI/360))
    return {d,other,box,maxHeight,narrow}
  }
  function frame(){
    setCropDepth(0)
    const bounds=framing()
    if(!bounds)return
    const {d,other,box,maxHeight,narrow}=bounds
    camera.up.set(0,1,0)
    baseDistance=d
    orbit.target.set(other?0:(box.max.x+box.min.x)*.32,maxHeight*(narrow?.477:.482),0)
    camera.position.set(orbit.target.x,orbit.target.y+d*.048,d)
    orbit.update();render()
  }
  // Resize the canvas, controls and overlays together. The reference board
  // has its own cameras and needs the entire viewport for its grid.
  function layoutGate(){
    if(!viewport)return
    const active=!!cropGate&&!preview
    viewport.classList.toggle('camera-gate',active)
    if(active)host.style.setProperty('--gate',cropGate)
    else host.style.removeProperty('--gate')
    measure()
  }
  let lastWidth,lastHeight
  function measure(){
    const w=host.clientWidth,h=host.clientHeight
    const aspect=viewport&&cropGate||w/h
    if(!w||!h||w===lastWidth&&h===lastHeight&&aspect===camera.aspect)return false
    lastWidth=w;lastHeight=h
    renderer.setSize(w,h,!viewport);camera.aspect=aspect
    return true
  }
  // The observer also reports the initial size after the requested crop.
  // A duplicate notification must not reset a skin close-up to full body.
  function resize(){
    if(!measure())return
    if(cropGate)syncField()
    else if(Number.isFinite(cameraState?.fov))camera.fov=readOptics(cameraState,camera.aspect,body.native?.camera).vfov
    camera.updateProjectionMatrix()
    if(ready){
      const next=framing().d
      // Retain the user's pivot, orientation and zoom when docking a panel.
      if(!cropGate&&Math.abs(orbit.getDistance()/baseDistance-1)<.01){
        camera.position.sub(orbit.target).multiplyScalar(next/baseDistance).add(orbit.target)
      }
      baseDistance=next
      orbit.update();render()
    }
  }
  function clearComparison(){
    sequence++
    if(!reference)return
    reference.figure.dispose();reference.floor.destroy();reference.wire.dispose();reference=null
    for(const node of [figure.group,floor.floor,wire.lines])node.position.set(0,node.position.y,0)
    renderer.shadowMap.needsUpdate=true
  }
  async function compare(model,look,caption){
    clearComparison()
    if(!model){frame();return}
    const ticket=sequence
    const other=await createFigure(body)
    if(ticket!==sequence){other.dispose();return}
    other.surface.material.addEventListener('bodytexture',()=>render())
    other.surface.keyDisk.update(keyDiskScale(light.activeKey,appearance?.keyDiameter),light.activeKey)
    const shadow=createFloor(renderer,scene)
    const topology=createWire(body,other.mesh)
    other.update(model,{...look,quality:appearance?.quality});shadow.refresh(other.geometry);topology.update(look.shade==='wire')
    shadow.surface.uniforms.deep.value=floor.surface.uniforms.deep.value
    scene.add(other.group,topology.lines)
    reference={figure:other,model,look:{...look},floor:shadow,wire:topology,caption,stature:model.values[body.engine==='epic'?0:'height']}
    frame()
  }
  function previewSurface(frame){
    state={...state,positions:frame.positions,normals:frame.normals,values:frame.values??state.values}
    figure.previewSurface(frame)
    wire.update(appearance.shade==='wire')
    render()
  }
  function update(m,look=studioLook,fit=false,contactOnly=false){
    // Update wearable geometry in the same frame as body edits and motion playback.
    for(const updateLayer of onUpdate)look=updateLayer(m,look)??look
    state=m;appearance=look
    seat.update(m)
    if(contactOnly&&ready&&!fit&&!reference){
      // The pose, camera, styling and ground contact stay fixed while
      // sliding a thigh band. Keep the moving shadow on the wearer live.
      figure.update(m,look,true)
      wire.update(look.shade==='wire')
      renderer.shadowMap.needsUpdate=true
      render()
      return
    }
    quality.apply(look)
    figure.update(m,look)
    wire.update(look.shade==='wire')
    const mood=light.setMood(look.light,look)
    const diskScale=keyDiskScale(light.activeKey,look.keyDiameter)
    figure.surface.keyDisk.update(diskScale,light.activeKey)
    if(reference)reference.figure.surface.keyDisk.update(diskScale,light.activeKey)
    const backdrop=solidBackdrop(look)
    const deep=backdrop?new T.Color(backdrop).getHSL({}).l<.28:mood.deep>.5
    host.parentElement.dataset.tone=deep?'dark':'light'
    // As with the mood gradients, leave exported transparent pixels intact.
    host.style.background=backdrop||mood.bg
    floor.surface.uniforms.deep.value=mood.deep
    if(reference){
      reference.floor.surface.uniforms.deep.value=mood.deep
      const other=reference.look
      reference.figure.surface.quality(appearance.quality)
      if(other.clothing!==look.clothing||other.shade!==look.shade){
        other.clothing=look.clothing
        other.shade=look.shade
        reference.figure.update(reference.model,{...other,quality:appearance.quality})
        reference.wire.update(other.shade==='wire')
      }
    }
    floor.floor.visible=look.floor!==false
    if(reference)reference.floor.floor.visible=floor.floor.visible
    // A local edit above the ground leaves the contact patch alone.
    // Keep the main shadow live and refresh ground contact on release.
    // Under pressure, defer the contact-shadow and shadow-map refreshes
    // to the idle refinement frame instead of paying them per edit.
    if(quality.stats.pressure<2){
      if(!look.fixedGround)lastFloor=updateFloorShadow(floor,figure.geometry,m,lastFloor,performance.now(),figure.group)
      renderer.shadowMap.needsUpdate=true
    }
    ready=true
    if(fit)frame()
    else render()
  }
  if(figure.studio)figure.studio.render=(shadows=true)=>{
    if(shadows)renderer.shadowMap.needsUpdate=true
    render()
  }
  const observer=new ResizeObserver(resize);observer.observe(host);resize()
  let dragging=false
  function requestOrbit(){
    if(!orbitFrame)orbitFrame=requestAnimationFrame(()=>{orbitFrame=0;render()})
  }
  orbit.addEventListener('change',()=>{
    if(orbit.state>=0)dragging=true
    // Camera tools call update() and then render() synchronously. Let that
    // draw (or a playing animation) consume the change. Raw pointer and
    // wheel events share one pending draw even on an otherwise idle stage.
    requestOrbit()
  })
  orbit.addEventListener('end',()=>{
    // A drag can pause for longer than the idle timer. Finish refinement
    // on release, even if the last pointer move was drawn long ago.
    if(dragging)requestOrbit()
    dragging=false
  })
  function setPreview(draw){
    preview=draw
    if(cropGate)layoutGate()
  }
  return {renderer,quality,setPreview,get camera(){return camera},setProjection,setLens,setOptics,padding,orbit,scene,frame,render,update,previewSurface,onRender,onUpdate,light,floor,figure,compare,clearComparison,
    setCropDepth,get cropDepth(){return cropDepth},get cropGate(){return cropGate},
    get floors(){return reference?[floor.floor,reference.floor.floor]:[floor.floor]},
    get baseDistance(){return baseDistance},get model(){return state},get look(){return appearance},get reference(){return reference},
    dispose(){
      viewport?.classList.remove('camera-gate');host.style.removeProperty('--gate')
      seat.dispose();cancelAnimationFrame(orbitFrame);detail.dispose();quality.dispose();clearComparison();wire.dispose();observer.disconnect();orbit.dispose();figure.dispose();floor.destroy();light.dispose();renderer.dispose();renderer.domElement.remove()}}
}

export function keepFrame(m){
  // Pose engines deliberately reuse buffers on the next edit.
  const frozen={...m}
  for(const k of Object.keys(m))if(ArrayBuffer.isView(m[k]))frozen[k]=m[k].slice()
  if(m.skin)frozen.skin=Object.fromEntries(Object.entries(m.skin).map(([key,v])=>[key,v.slice()]))
  return frozen
}
