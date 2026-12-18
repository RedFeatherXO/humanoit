import {test} from 'node:test'
import assert from 'node:assert/strict'

// No silent JS fallback: without WebAssembly this must be a hard error.
globalThis.WebAssembly = undefined
const {kernels, kernelsReady} = await import('../../src/body/kernels.js')
const {sculptWasm} = await import('../../src/body/sculpt-wasm.js')

test('no WebAssembly: hard error, no silent fallback', async () => {
  await assert.rejects(kernelsReady, /WASM kernels failed to load/)
  assert.throws(() => kernels(), /WASM kernels failed to load/)
  const v = new Float32Array(9)
  assert.throws(() => sculptWasm(v, new Float32Array(9),
    {arms: new Float32Array(3), legs: new Float32Array(3), neck: new Float32Array(3)}, {}),
    /WASM kernels failed to load/)
})
