// A slider drag fires far more input events than the editor can apply:
// each one used to run a full synchronous fit and draw, so queued events
// replayed stale values long after the pointer moved on. Coalesce drag
// values to the latest one per animation frame. The final value is never
// lost: the end/commit send flushes the pending drag, then applies itself
// synchronously, so release still lands exactly where the thumb is.
export function dragCoalescer(apply,{
  schedule=fn=>requestAnimationFrame(fn),
  cancel=id=>cancelAnimationFrame(id)
}={}){
  let pending,id=null
  return {
    push(value){
      pending=value
      if(id!=null)return
      id=schedule(()=>{
        id=null
        const value=pending
        pending=undefined
        if(value!==undefined)apply(value)
      })
    },
    // Apply the queued sample now. Release flushes instead of dropping:
    // the drag edit warms the preview/caches the end edit then reuses,
    // so drag+end is cheaper than end alone.
    flush(){
      if(id!=null){cancel(id);id=null}
      const value=pending
      pending=undefined
      if(value!==undefined)apply(value)
    },
    get pending(){return pending!==undefined}
  }
}
