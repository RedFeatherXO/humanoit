import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import {createWire,edgeIndex} from '../../src/studio/wire.js'

// Two quads sharing the 1-4 edge, through a base-index remap.
const body={quads:new Uint32Array([0,1,2,3,1,4,5,2]),baseIndex:new Uint32Array([10,11,12,13,14,15])}
const mesh=()=>({material:{},geometry:{
  attributes:{position:new T.BufferAttribute(new Float32Array(48),3)},
  userData:{}}})

test('edgeIndex dedupes shared edges and applies the base remap',()=>{
  const edges=edgeIndex(body.quads,4,body.baseIndex)
  assert.deepEqual([...edges],[10,11,11,12,11,14,12,13,14,15])
})

test('edgeIndex handles triangle indices without a remap',()=>{
  const edges=edgeIndex(new Uint32Array([0,1,2,1,3,2]),3)
  assert.deepEqual([...edges],[0,1,1,2,1,3])
})

test('createWire builds no index until first visible, then reuses it',()=>{
  const wire=createWire(body,mesh())
  assert.equal(wire.lines.geometry.index,null)
  wire.update(false)
  assert.equal(wire.lines.geometry.index,null)
  wire.update(true)
  const index=wire.lines.geometry.index
  assert.ok(index)
  assert.equal(index.count,10)
  wire.update(false)
  wire.update(true)
  assert.equal(wire.lines.geometry.index,index)
  wire.dispose()
})

test('dispose before first visible is safe',()=>{
  const wire=createWire(body,mesh())
  wire.dispose()
})
