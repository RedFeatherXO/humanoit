// A 60 Hz compositor, a 30 Hz clip or a paused tab is not a GPU timer.
// Measure submission separately and poll completed GPU queries without
// blocking. On devices with no timer query, check for outstanding work.
export function pressureController(){
  // Start reduced and earn full quality: progressive refinement from
  // the first frame instead of paying full price to learn.
  let pressure=2,over=0,under=0,severe=0
  return {
    sample(cpu,gpu,late,lateMs){
      // Timer queries and fences are issued every third frame. A fast
      // submission between observations says nothing about GPU headroom.
      // CPU overruns still count immediately, even without a GPU result.
      if(gpu==null&&late==null&&cpu<=16)return pressure
      // A fence still unsignaled when the next frame begins proves the
      // GPU needed at least that long, however fast submission was.
      // On a software rasterizer the timer query may report late or
      // never, so this is the only honest GPU time available.
      const ms=Math.max(cpu,gpu||0,late?lateMs||51:0)
      // Reserve the last step for sustained GPU overload on HiDPI
      // displays. A shader compile or CPU-only edit must not trigger it.
      if(pressure===3&&gpu!=null){
        severe=gpu>16?severe+1:Math.max(0,severe-1)
        if(severe>=8){pressure=4;severe=0}
      }else if(pressure!==3)severe=0
      if(late||ms>16){
        under=0
        // A frame that blocks for a quarter second or more (software
        // rasterizer, very slow GPU) must reach the final reduction at
        // once. Timer queries may never report on such devices, and
        // waiting for sustained GPU evidence leaves every panel click
        // paying near-full price. Fast frames still earn quality back.
        if(ms>250){pressure=4;over=0;severe=0}
        // A single very slow frame (panel click after idle) is enough
        // evidence; sparse clicks would otherwise never raise pressure.
        else if(ms>50&&pressure<3){pressure=Math.min(3,pressure+2);over=0}
        else if(++over>=4){if(pressure<3)pressure++;over=0}
      }else if(ms<12){
        over=Math.max(0,over-1)
        if(++under>=20){pressure=Math.max(0,pressure-1);under=0}
      }else{under=0;over=Math.max(0,over-1)}
      return pressure
    }
  }
}

// Render scale for a pressure level. Even area ratios between steps
// (~0.55-0.65x pixels each) so every pressure change buys a similar
// frame-time factor; the old .5->.25 jump quartered pixels in one
// visible pop. Mild reductions keep at least CSS resolution on HiDPI
// displays, but that floor must not cancel them outright: at pixel
// ratio 1 it pinned pressure 1/2 to scale 1, so the reduced starting
// pressure never reduced the first frame and a slow device paid a
// full-resolution render (seconds on a software rasterizer) before
// the controller could learn anything.
export function previewScale(pressure,dragging,pixelRatio){
  const desired=dragging?.3:pressure===4?.3:pressure===3?.45:pressure===2?.6:pressure===1?.75:1
  const floor=pressure>=3||dragging||pixelRatio<=1?0:Math.min(1,1/pixelRatio)
  return Math.max(desired,floor)
}

export function frameBudget(renderer,stats){
  const gl=renderer.getContext(),ext=gl.getExtension('EXT_disjoint_timer_query_webgl2')
  const controller=pressureController(),pool=[],pending=[]
  let current,fence,previous=-Infinity,pressure=0,tick=0
  Object.assign(stats,{targetMs:1000/120,cpuMs:0,gpuMs:null,pressure:0,scale:1,late:false})
  function begin(dragging=false){
    const now=performance.now(),elapsed=now-previous
    previous=now
    let late=null,gpu=null
    if(fence){
      late=gl.getSyncParameter(fence,gl.SYNC_STATUS)===gl.UNSIGNALED
      gl.deleteSync(fence);fence=null
    }
    if(ext&&pending.length){
      const invalid=gl.getParameter(ext.GPU_DISJOINT_EXT)
      while(pending.length&&(invalid||gl.getQueryParameter(pending[0],gl.QUERY_RESULT_AVAILABLE))){
        const q=pending.shift()
        if(!invalid)gpu=gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6
        pool.push(q)
      }
      if(gpu!=null)stats.gpuMs=gpu
    }
    const active=elapsed<85
    stats.late=late===true
    // Sample even after idle gaps: sparse panel clicks are exactly the
    // frames that must teach the controller, otherwise pressure stays 0.
    pressure=controller.sample(stats.cpuMs,gpu,late,elapsed)
    if(active){
      if(ext&&pending.length<4&&!gl.getQuery(ext.TIME_ELAPSED_EXT,gl.CURRENT_QUERY)){
        current=pool.pop()||gl.createQuery()
        if(current)gl.beginQuery(ext.TIME_ELAPSED_EXT,current)
      }
    }
    // Keep the learned pressure across idle gaps: resetting to full
    // quality after every pause made the first click after idle pay a
    // full-quality frame plus temporal refinements.
    return pressure
  }
  function end(start){
    if(current){
      gl.endQuery(ext.TIME_ELAPSED_EXT)
      pending.push(current);current=null
    }
    mark()
    stats.cpuMs=performance.now()-start
  }
  // Fence every frame, timer query or not: refinement decisions need
  // to know whether the GPU is still busy with the last frame, and
  // timer results alone arrive too late to stop a queued backlog.
  function mark(){
    if(fence)gl.deleteSync(fence)
    fence=gl.fenceSync?gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0):null
  }
  // Is the GPU still working on the last submitted frame? Refinement
  // steps ask before queueing a larger render behind it.
  function busy(){
    return fence?gl.getSyncParameter(fence,gl.SYNC_STATUS)===gl.UNSIGNALED:false
  }
  // Has the last submitted frame demonstrably finished? Unlike !busy(),
  // this is false before any frame was fenced, so callers cannot treat
  // "nothing submitted yet" as proof the device is fast. Without fence
  // support there is no proof either way; fall back to the CPU gates.
  function settled(){
    if(!gl.fenceSync)return true
    return !!fence&&gl.getSyncParameter(fence,gl.SYNC_STATUS)!==gl.UNSIGNALED
  }
  // Refinement and accumulation paints happen outside begin/end, but
  // their cost is frame cost all the same: without feeding it back, the
  // controller only ever sees the cheap reduced submission and keeps
  // scheduling larger renders behind it.
  function note(cpuMs){
    pressure=controller.sample(cpuMs,null,false)
    return pressure
  }
  function dispose(){
    if(fence)gl.deleteSync(fence)
    for(const q of [...pool,...pending])gl.deleteQuery(q)
  }
  return {begin,end,busy,settled,mark,note,dispose}
}

// Reflect compiled programs one per macrotask. Three's first-use
// reflection is where a not-yet-linked program blocks; chunking it
// keeps the UI painting between programs while the rest keep
// compiling on driver threads, instead of one block for the scene.
// With KHR_parallel_shader_compile each program is polled until
// ready (bounded); without it reflection itself is the wait, still
// chunked. Resolves true when done, false when cancelled.
export function reflectPrograms(programs,{parallel=false,timeoutMs=15000,
  now=()=>performance.now(),schedule=(fn,ms)=>setTimeout(fn,ms)}={}){
  const queue=[...programs],deadline=now()+timeoutMs
  let cancelled=false,timer,finish
  const done=new Promise(resolve=>{finish=resolve
    const step=()=>{
      if(cancelled)return resolve(false)
      const program=queue[0]
      if(program&&parallel&&now()<deadline&&!program.isReady()){
        timer=schedule(step,16);return
      }
      if(program){
        queue.shift()
        try{program.getUniforms()}catch{}
        timer=schedule(step,0);return
      }
      resolve(true)
    }
    timer=schedule(step,0)
  })
  return {done,cancel(){cancelled=true;clearTimeout(timer);finish(false)}}
}
