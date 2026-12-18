import test from 'node:test'
import assert from 'node:assert/strict'
import {dragCoalescer} from '../../src/app/drag-coalesce.js'

function harness(){
  const applied=[],queue=new Map()
  let next=1
  const coalescer=dragCoalescer(v=>applied.push(v),{
    schedule:fn=>{const id=next++;queue.set(id,fn);return id},
    cancel:id=>queue.delete(id)
  })
  const frame=()=>{const fns=[...queue.values()];queue.clear();for(const fn of fns)fn()}
  return {applied,coalescer,frame,queued:()=>queue.size}
}

test('a burst of drag values applies only the latest, once per frame',()=>{
  const {applied,coalescer,frame,queued}=harness()
  for(let i=1;i<=10;i++)coalescer.push(i)
  assert.deepEqual(applied,[])
  assert.equal(queued(),1)
  frame()
  assert.deepEqual(applied,[10])
  coalescer.push(11);coalescer.push(12)
  frame()
  assert.deepEqual(applied,[10,12])
})

test('flush applies the queued drag once so release keeps the preview warm-up',()=>{
  const {applied,coalescer,frame,queued}=harness()
  coalescer.push(1);coalescer.push(2)
  coalescer.flush()
  assert.deepEqual(applied,[2])
  assert.equal(coalescer.pending,false)
  assert.equal(queued(),0)
  frame()
  assert.deepEqual(applied,[2])
  // Flushing with nothing queued is a no-op; dragging again still works.
  coalescer.flush()
  coalescer.push(3)
  frame()
  assert.deepEqual(applied,[2,3])
})

test('a value pushed from within apply is not lost',()=>{
  const applied=[],queue=[]
  const coalescer=dragCoalescer(v=>{
    applied.push(v)
    if(v===1)coalescer.push(2)
  },{schedule:fn=>{queue.push(fn);return queue.length},cancel:()=>{}})
  coalescer.push(1)
  while(queue.length)queue.shift()()
  assert.deepEqual(applied,[1,2])
})
