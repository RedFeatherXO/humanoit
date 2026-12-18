import {test} from 'node:test'
import assert from 'node:assert/strict'
import {kernelsReady, f32, u32} from '../../src/body/kernels.js'

// fair_passes (rust-kernels) must match the JS Jacobi fairing passes it
// replaces in src/body/creases.js fair(): 18 passes blending each active
// vertex towards the mean of its welded neighbours, inactive vertices
// untouched.
test('fair_passes matches JS crease fairing', async () => {
  const api = await kernelsReady
  assert.equal(typeof api.fair_passes, 'function')
  const N = 73639, A = 5000
  const base = new Float32Array(N * 3).map((_, i) => Math.sin(i) * 50)
  const indices = new Int32Array(A), coordsList = [], offsets = new Int32Array(A + 1)
  const blends = new Float32Array(A).map((_, i) => (i % 7) / 10)
  for (let i = 0; i < A; i++) {
    indices[i] = 3 * ((i * 13) % N)
    for (let k = 0; k < 6; k++) coordsList.push(3 * ((i * 13 + k * 7 + 3) % N))
    offsets[i + 1] = coordsList.length
  }
  const coords = Int32Array.from(coordsList)
  // JS reference (same math as src/body/creases.js)
  const ref = new Float32Array(base), temp = new Float32Array(3 * A)
  for (let pass = 0; pass < 18; pass++) {
    for (let i = 0; i < A; i++) {
      const start = offsets[i], end = offsets[i + 1], j = indices[i]
      let x = 0, y = 0, z = 0
      for (let k = start; k < end; k++) {
        const a = coords[k]
        x += ref[a]; y += ref[a + 1]; z += ref[a + 2]
      }
      const w = blends[i], r = w / (end - start)
      temp[3 * i] = ref[j] * (1 - w) + x * r
      temp[3 * i + 1] = ref[j + 1] * (1 - w) + y * r
      temp[3 * i + 2] = ref[j + 2] * (1 - w) + z * r
    }
    for (let i = 0; i < A; i++) {
      const j = indices[i]
      ref[j] = temp[3 * i]; ref[j + 1] = temp[3 * i + 1]; ref[j + 2] = temp[3 * i + 2]
    }
  }
  const vp = api.alloc(N * 3), ip = api.alloc(A), cp = api.alloc(coords.length)
  const op = api.alloc(A + 1), bp = api.alloc(A), tp = api.alloc(3 * A)
  f32(vp, N * 3).set(base)
  u32(ip, A).set(indices)
  u32(cp, coords.length).set(coords)
  u32(op, A + 1).set(offsets)
  f32(bp, A).set(blends)
  api.fair_passes(vp, ip, cp, op, bp, tp, A, 18)
  const got = f32(vp, N * 3)
  for (let i = 0; i < N * 3; i++)
    assert.ok(Math.abs(got[i] - ref[i]) < 1e-5, `vertex float ${i}: ${got[i]} vs ${ref[i]}`)
})
