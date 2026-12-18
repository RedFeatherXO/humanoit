import {glassesPass} from '../clothing/night/glasses-pass.js'
import {frameBudget,previewScale,reflectPrograms} from './frame-budget.js'
import * as T from 'three'
import {vertexShader,glareShader,compositeShader,resolveShader} from './quality-glsl.js'
import {currentQuality,renderDimensions} from './quality.js'

const sceneSamples=[[0,0],[.375,.125],[-.125,.375]]
const shader=(fragmentShader,bindings)=>{
  const uniforms=Object.fromEntries(Object.entries(bindings).map(([k,value])=>[k,{value}]))
  return new T.ShaderMaterial({uniforms,vertexShader,fragmentShader,depthTest:false,depthWrite:false,
    blending:T.NoBlending,transparent:false,toneMapped:false})
}
export function qualityPipeline(renderer){
  const glasses=glassesPass(renderer)
  const float=renderer.extensions.has('EXT_color_buffer_float')
  const type=float?T.HalfFloatType:T.UnsignedByteType
  function target(depth=false){
    const depthTexture=depth?new T.DepthTexture(1,1,T.UnsignedIntType):null
    return new T.WebGLRenderTarget(1,1,{type,depthBuffer:depth,depthTexture})
  }
  const full=[target(true),target(),target()],fast=[target(true),target(),target()]
  // Unprocessed Studio blends transparent fibers and fabric in display
  // space. Three uses the XR target flag for display-referred output,
  // including shader conversion and an unencoded RGBA8 attachment.
  // A linear HDR intermediate here changes lace, hair and floor brightness.
  const display=new T.WebGLRenderTarget(1,1,{colorSpace:renderer.outputColorSpace})
  display.isXRRenderTarget=true
  const buffer=[target(),target()]
  const present=shader(`
    varying vec2 st;
    uniform sampler2D image;
    void main(){
      gl_FragColor=texture2D(image,st);
    }`,{image:null})
  const view=new T.Camera(),geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3))
  const filter=shader(glareShader,{source:null,stepUV:new T.Vector2(),exposure:1,isolate:true})
  const resolve=shader(resolveShader,{incoming:null,history:null,weight:1})
  const composite=shader(compositeShader,{
    image:null,viewDepth:null,glare:null,texel:new T.Vector2(),
    lens:new T.Vector4(),grade:new T.Vector4(),fx:new T.Vector4(),projection:new T.Vector4(),
    perspective:true,indirectLight:true,smoothEdges:true,blur:0,blurLimit:0,blueFix:0,motion:new T.Matrix4()
  })
  const quad=new T.Mesh(geometry,present)
  quad.frustumCulled=false
  // Resolve the display blit's uniforms before any expensive scene draws
  // are queued. Otherwise the first adaptive frame synchronously waits for
  // all of them when Three queries the new program's link status.
  if(renderer.getPixelRatio()>1.25){
    renderer.compile(quad,view)
    renderer.properties.get(present).currentProgram.getUniforms()
  }
  const previous=new T.Matrix4(),now=new T.Matrix4(),inverse=new T.Matrix4(),original=new T.Matrix4()
  const u=composite.uniforms
  let delayed=0,request=0,valid=false,refinements=0,live=false,active=false,warmed=false,warming=null,warmMs=0
  const stats={width:0,height:0,samples:0,hdr:float,processing:false}
  if(typeof window!=='undefined')window.__humanoitQuality=stats // perf-report reads scale/pressure
  const budget=frameBudget(renderer,stats)
  let evict
  function trim(){
    clearTimeout(evict)
    evict=0
    display.setSize(1,1)
    for(const t of fast)t.setSize(1,1)
  }
  function pass(material,to){
    quad.material=material
    renderer.setRenderTarget(to)
    renderer.render(quad,view)
  }
  function cancel(){
    clearTimeout(delayed);cancelAnimationFrame(request);delayed=request=0
  }
  function clear(){
    cancel()
    if(active)for(const rt of [...full,...fast,...buffer])rt.setSize(1,1)
    active=false;valid=false
  }
  function apply(appearance){
    const profile=currentQuality(appearance?.quality)
    const shadows=profile?.flags.bDynamicShadows!==false
    if(renderer.shadowMap.enabled!==shadows){
      renderer.shadowMap.enabled=shadows
      renderer.shadowMap.needsUpdate=true
    }
    if(live!==!!profile){valid=false;live=!!profile;trim()}
    if(!profile&&active)clear()
  }
  // The first draw otherwise compiles every scene program one by one on
  // first use: linkProgram is submitted and Three's lazy uniform
  // reflection immediately waits for it, so a dozen large fragment
  // shaders (body, garments, eyes, teeth, hair) serialize into a single
  // multi-second main-thread block before anything paints. Submit all
  // programs together instead, let the driver compile them in parallel
  // while the UI paints, and only then paint the (coalesced) first
  // frame. With KHR_parallel_shader_compile readiness is polled; without
  // it a macrotask yield still lets background compilation progress.
  // Stills and render-target draws (exports, captures) never defer.
  function submitWarm(scene,camera,look){
    const materials=new Set()
    scene.traverseVisible(object=>{
      if(object.material)for(const m of [].concat(object.material))materials.add(m)
    })
    try{
      // Programs are keyed by the active target's color space: the
      // profile path draws the scene into a linear buffer, the plain
      // path into the display target. Compile the variant that the
      // first paint will actually use, not a canvas variant.
      renderer.setRenderTarget(currentQuality(look?.quality)?fast[0]:display)
      renderer.compile(scene,camera)
      for(const m of [present,filter,resolve,composite]){
        quad.material=m;materials.add(m);renderer.compile(quad,view)
      }
      renderer.getContext().flush?.()
    }finally{renderer.setRenderTarget(null)}
    const programs=new Set()
    for(const m of materials)
      for(const program of renderer.properties.get(m)?.programs?.values()??[])programs.add(program)
    return [...programs]
  }
  function draw(scene,camera,orbit,look,still=false){
    cancel()
    const output=renderer.getRenderTarget()
    const adaptive=!still&&!output
    if(adaptive&&!warmed){
      if(warming){warming.args=[scene,camera,orbit,look,still];return}
      let programs=[]
      try{programs=submitWarm(scene,camera,look)}catch{programs=[]}
      const started=performance.now()
      const gate=reflectPrograms(programs,{
        parallel:renderer.extensions.has('KHR_parallel_shader_compile')})
      warming={args:[scene,camera,orbit,look,still],gate}
      gate.done.then(ok=>{
        if(!ok||!warming)return
        const args=warming.args;warming=null;warmed=true
        warmMs=performance.now()-started
        draw(...args)
      })
      return
    }
    if(!adaptive&&warming){warming.gate.cancel();warming=null;warmed=true}
    const start=performance.now()
    const dragging=adaptive&&orbit.state>=0
    const pressure=adaptive?budget.begin(dragging):0
    function paint(level){
      const transmission=renderer.transmissionResolutionScale
      renderer.transmissionResolutionScale=level?Math.min(transmission,.5):transmission
      camera.userData.dragging=dragging
      camera.userData.previewError=1+.18*level
      stats.pressure=level
      try{renderScene(scene,camera,orbit,look,still,level,output)}
      finally{
        renderer.transmissionResolutionScale=transmission
        camera.userData.dragging=false
        camera.userData.previewError=1
        camera.userData.previewScale=1
      }
    }
    // A deferred first paint must not look cheap: its compile time is
    // frame cost, and refinement/accumulation gates read cpuMs. Without
    // this they queue larger renders behind the first frame and block
    // the next input for seconds on a software rasterizer.
    const warm=warmMs;warmMs=0
    if(warm){stats.cpuMs=Math.max(stats.cpuMs,warm);budget.note(warm)}
    try{paint(pressure)}finally{if(adaptive)budget.end(start)}
    if(warm)stats.cpuMs=Math.max(stats.cpuMs,warm)
    // Progressive refinement like Blender's viewport: step the render
    // resolution back up in stages instead of one full-quality frame.
    // Only when the reduced frame was cheap enough that a larger one is
    // affordable: after an expensive frame, jumping straight to full
    // quality (the old behaviour above 100 ms) made every panel click
    // pay for a second, even larger render and blocked the next input.
    // Stills and exports bypass this path and stay full quality.
    // Submission time alone lies on a software rasterizer: the CPU can
    // queue a frame in milliseconds while the GPU needs seconds, and
    // each refinement step then queues an even larger render behind
    // it, blocking the next input. Only refine when the last frame
    // demonstrably finished (fence signaled, GPU time small).
    if(pressure&&pressure<4&&!dragging&&stats.cpuMs<=100&&!stats.late&&(stats.gpuMs==null||stats.gpuMs<=25)){
      let level=pressure
      const step=()=>{
        // Only refine behind a frame that demonstrably finished within
        // the step interval. Waiting for a slow frame and then queueing
        // an even larger one behind it turned every panel click into a
        // multi-second main-thread block on software rasterizers: the
        // reduced frame is the honest quality for such a device, and
        // the next interaction redraws at the learned pressure anyway.
        if(!budget.settled())return
        level--
        request=requestAnimationFrame(()=>{
          if(level<=0)renderer.shadowMap.needsUpdate=true
          // On a software rasterizer the submission itself blocks for
          // seconds and the fence is already signaled afterwards, so
          // settled() alone cannot stop the chain. Time the paint,
          // feed it back as the frame cost the next draw samples, and
          // never schedule a larger step behind an expensive one.
          const started=performance.now()
          paint(Math.max(0,level));budget.mark()
          stats.cpuMs=performance.now()-started;budget.note(stats.cpuMs)
          if(level>0&&stats.cpuMs<=100)delayed=setTimeout(step,80)
        })
      }
      delayed=setTimeout(step,145)
    }
  }
  function renderScene(scene,camera,orbit,look,still,pressure,output){
    const profile=currentQuality(look?.quality)
    const canvas=renderer.domElement
    const scale=stats.scale=previewScale(pressure,camera.userData.dragging,renderer.getPixelRatio())
    camera.userData.previewScale=scale
    if(scale<1&&evict){clearTimeout(evict);evict=0}
    if(scale===1&&!evict&&(fast[0].width>1||display.width>1))evict=setTimeout(trim,12000)
    const [frame,temp,light]=scale<1?fast:full
    if(output||!profile&&scale===1){
      stats.width=canvas.width;stats.height=canvas.height;stats.samples=1;stats.processing=false
      glasses.render(scene,camera,!output&&!still);return
    }
    if(!profile){
      const w=Math.max(1,Math.round(canvas.width*scale)),h=Math.max(1,Math.round(canvas.height*scale))
      stats.width=w;stats.height=h;stats.samples=1;stats.processing=false
      display.setSize(w,h)
      try{
        renderer.setRenderTarget(display)
        glasses.render(scene,camera,!output&&!still)
        present.uniforms.image.value=display.texture
        pass(present,output)
      }finally{renderer.setRenderTarget(output)}
      return
    }
    active=true
    resolve.uniforms.incoming.value=frame.texture
    const {flags:f,post:p,optics:o}=profile
    const [w,h]=renderDimensions(canvas.width*scale,canvas.height*scale,profile,renderer.capabilities.maxTextureSize,still)
    // Temporal accumulation re-renders the whole scene per sample; only
    // start it when frames are actually cheap, not right after a slow
    // interactive frame.
    const canAccumulate=f.bTemporalAA&&!camera.userData.dragging&&!pressure&&!still&&w*h<=6000000&&stats.cpuMs<40&&!stats.late&&(stats.gpuMs==null||stats.gpuMs<25)
    if(frame.width!==w||frame.height!==h)valid=false
    frame.setSize(w,h)
    // Three replaces an attached DepthTexture on a render target resize.
    // Always take the texture from the current target, never a cached copy.
    u.viewDepth.value=frame.depthTexture
    u.texel.value.set(1/w,1/h)
    now.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
    inverse.copy(now).invert()
    if(valid)u.motion.value.multiplyMatrices(previous,inverse)
    else u.motion.value.identity()
    previous.copy(now)
    const proj=camera.projectionMatrix.elements
    const perspective=!!camera.isPerspectiveCamera
    u.projection.value.set(proj[0],proj[5],proj[10],proj[14])
    u.perspective.value=perspective
    u.indirectLight.value=f.bGlobalIllumination&&pressure<3
    const focus=o.focus>0?o.focus*.01:orbit.getDistance()
    const focal=.5*proj[0]*.02489
    const circle=f.bDepthOfField&&perspective&&o.fstop>0?focal*focal*w/(.04978*o.fstop*Math.max(.001,focus-focal)):0
    u.lens.value.set(focus,circle,0,0)
    const tone=f.bTonemapper
    // Manual exposure uses a 1/60 s, ISO 100 camera when the physical lens
    // option is on. A zero f-stop means a pinhole (no optical blur).
    const exposureScale=p.AutoExposureApplyPhysicalCameraExposure?1/(60*(o.fstop||2.8)**2):1
    const exposure=2**p.AutoExposureBias*exposureScale
    u.grade.value.set(exposure,p.VignetteIntensity,tone?p.ExpandGamut:0,tone?p.ToneCurveAmount:0)
    u.blueFix.value=tone?p.BlueCorrection:0
    u.fx.value.set(p.BloomIntensity,p.LensFlareIntensity,0,0)
    u.blur.value=valid&&!still?p.MotionBlurAmount:0
    u.blurLimit.value=p.MotionBlurMax*.01
    valid=!still
    const glare=p.BloomIntensity+p.LensFlareIntensity>0
    if(glare){
      const tw=Math.max(1,w>>2),th=Math.max(1,h>>2)
      light.setSize(tw,th);temp.setSize(tw,th)
    }else{light.setSize(1,1);temp.setSize(1,1)}
    if(!f.bTemporalAA||!pressure&&w*h>6000000)for(const target of buffer)target.setSize(1,1)
    stats.width=w;stats.height=h;stats.processing=true
    refinements=0
    function sample(){
      const j=refinements
      const [x,y]=sceneSamples[j]
      const previousTarget=renderer.getRenderTarget()
      original.copy(camera.projectionMatrix)
      try{
        if(j){
          const values=camera.projectionMatrix.elements
          values[perspective?8:12]+=x*2/w
          values[perspective?9:13]+=y*2/h
          camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
        }
        renderer.setRenderTarget(frame)
        glasses.render(scene,camera,!output&&!still)
        let src=frame.texture
        if(j){
          resolve.uniforms.history.value=buffer[1-(j&1)].texture
          resolve.uniforms.weight.value=1/(j+1)
          pass(resolve,buffer[j&1])
          src=buffer[j&1].texture
        }
        u.image.value=src
        if(glare){
          const g=filter.uniforms
          g.exposure.value=exposure;g.source.value=src;g.isolate.value=true
          g.stepUV.value.set(1/temp.width,0)
          pass(filter,temp)
          g.source.value=temp.texture;g.isolate.value=false
          g.stepUV.value.set(0,1/light.height)
          pass(filter,light)
          u.glare.value=light.texture
        }else u.glare.value=null
        if(j)u.blur.value=0
        u.smoothEdges.value=f.bTemporalAA&&j===0
        pass(composite,previousTarget)
        stats.samples=++refinements
      }finally{
        if(j){
          camera.projectionMatrix.copy(original)
          camera.projectionMatrixInverse.copy(original).invert()
        }
        renderer.setRenderTarget(previousTarget)
      }
    }
    function step(){
      if(refinements>1&&!budget.settled())return
      // Seed history only once the camera actually settles. An interactive
      // frame never writes or samples either full-size history buffer.
      if(refinements===1){
        for(const target of buffer)target.setSize(w,h)
        resolve.uniforms.history.value=null
        resolve.uniforms.weight.value=1
        try{pass(resolve,buffer[0])}finally{renderer.setRenderTarget(output)}
      }
      const started=performance.now()
      sample()
      budget.mark()
      stats.cpuMs=performance.now()-started;budget.note(stats.cpuMs)
      if(refinements<sceneSamples.length&&stats.cpuMs<=100)request=requestAnimationFrame(step)
    }
    sample()
    // Restart on motion. Never accumulate a stale silhouette across a rig
    // edit or camera cut. The first frame is always referenceable on its own.
    // cpuMs/gpuMs above describe earlier frames, not this one: re-check
    // the fence when accumulation would start, and before every extra
    // sample, so a frame that is still rendering seconds later never
    // gets two more full scene renders queued behind it.
    if(canAccumulate)delayed=setTimeout(()=>{
      if(!still&&!budget.settled())return
      request=requestAnimationFrame(step)
    },155)
  }
  function dispose(){
    if(warming){warming.gate.cancel();warming=null}
    cancel()
    clearTimeout(evict)
    budget.dispose()
    for(const t of [...full,...fast,display,...buffer,geometry,filter,resolve,composite,present])t.dispose()
  }
  return {draw,apply,stats,dispose,cancel}
}
