import {test} from 'node:test'
import assert from 'node:assert/strict'

// Simulate an environment without WebAssembly (or a failed WASM load):
// kernels() must return null so every caller takes its JS fallback path.
globalThis.WebAssembly = undefined
const {kernels} = await import('../../src/body/kernels.js')
const {sculptWasm} = await import('../../src/body/sculpt-wasm.js')

test('no WebAssembly: kernels() is null, sculpt falls back to JS', () => {
  assert.equal(kernels(), null)
  const v = new Float32Array(9)
  assert.equal(sculptWasm(v, new Float32Array(9),
    {arms: new Float32Array(3), legs: new Float32Array(3), neck: new Float32Array(3)}, {}), false)
})
