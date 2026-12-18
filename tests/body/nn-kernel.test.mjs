import {test} from 'node:test'
import assert from 'node:assert/strict'
import {kernelsReady, f32, u32} from '../../src/body/kernels.js'

// sparse_relu (rust-kernels) must match the JS corrective NN it
// replaces in src/body/rig.js state(): hidden[row[i]] +=
// features[col[i]] * data[i] over all nonzeros, then ReLU. Entries
// reach the kernel sorted by row (rig.js sorts once at setup), so
// rows without entries must stay zero.
test('sparse_relu matches JS corrective NN', async () => {
  const api = await kernelsReady
  assert.equal(typeof api.sparse_relu, 'function')
  const F = 750, H = 3000, NNZ = 150000
  let s = 42
  const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
  const row = new Uint16Array(NNZ), col = new Uint16Array(NNZ), data = new Float32Array(NNZ)
  for (let i = 0; i < NNZ; i++) {
    // Leave every 97th hidden unit empty on purpose.
    let r = Math.floor(rnd() * H)
    if (r % 97 === 0) r++
    row[i] = r
    col[i] = Math.floor(rnd() * F)
    data[i] = rnd() - 0.5
  }
  const features = new Float64Array(F).map(() => rnd() - 0.5)
  // JS reference (same math as src/body/rig.js, unsorted input)
  const ref = new Float64Array(H)
  for (let i = 0; i < NNZ; i++) ref[row[i]] += features[col[i]] * data[i]
  for (let i = 0; i < H; i++) if (ref[i] < 0) ref[i] = 0
  const order = Array.from({length: NNZ}, (_, i) => i).sort(
    (a, b) => row[a] - row[b] || col[a] - col[b]
  )
  const fp = api.alloc(F), rp = api.alloc(NNZ), cp = api.alloc(NNZ)
  const dp = api.alloc(NNZ), hp = api.alloc(H)
  f32(fp, F).set(features)
  u32(rp, NNZ).set(order.map((i) => row[i]))
  u32(cp, NNZ).set(order.map((i) => col[i]))
  f32(dp, NNZ).set(order.map((i) => data[i]))
  api.sparse_relu(fp, rp, cp, dp, hp, NNZ, H)
  const got = f32(hp, H)
  for (let i = 0; i < H; i++)
    assert.ok(Math.abs(got[i] - ref[i]) < 1e-4, `hidden ${i}: ${got[i]} vs ${ref[i]}`)
})
