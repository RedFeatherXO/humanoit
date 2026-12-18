import {test} from 'node:test'
import assert from 'node:assert/strict'
import {kernelsReady, f32, u32} from '../../src/body/kernels.js'

// finish_expand (rust-kernels) must match the JS expand+normals passes
// it replaces in body evaluate(), including scale/dy and the
// computeNormals=0 path leaving the normal output untouched.
test('finish_expand matches JS expand and vertex normals', async () => {
  const api = await kernelsReady
  assert.equal(typeof api.finish_expand, 'function')
  const W = 40, H = 30, welded = W * H, vertCount = 1500
  const pos = new Float32Array(welded * 3), tri = []
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 3
    pos[i] = x * .1; pos[i + 1] = y * .1; pos[i + 2] = Math.sin(x * .3) * Math.cos(y * .2)
  }
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
    const a = y * W + x
    tri.push(a, a + 1, a + W, a + 1, a + W + 1, a + W)
  }
  const tris = Uint32Array.from(tri)
  const baseIndex = Uint32Array.from({length: vertCount}, (_, i) => (i * 7) % welded)
  const scale = .01, dy = -.5
  // JS reference (same math as src/body/index.js)
  const refPos = new Float32Array(vertCount * 3), refNorm = new Float32Array(vertCount * 3)
  const n = new Float32Array(welded * 3)
  for (let i = 0; i < tris.length; i += 3) {
    const a = tris[i] * 3, b = tris[i + 1] * 3, c = tris[i + 2] * 3
    const x = pos[b] - pos[a], y = pos[b + 1] - pos[a + 1], z = pos[b + 2] - pos[a + 2]
    const X = pos[c] - pos[a], Y = pos[c + 1] - pos[a + 1], Z = pos[c + 2] - pos[a + 2]
    const dx = y * Z - z * Y, dyy = z * X - x * Z, dz = x * Y - y * X
    for (const k of [a, b, c]) { n[k] += dx; n[k + 1] += dyy; n[k + 2] += dz }
  }
  for (let i = 0; i < n.length; i += 3) {
    const k = 1 / (Math.sqrt(n[i] * n[i] + n[i + 1] * n[i + 1] + n[i + 2] * n[i + 2]) || 1)
    n[i] *= k; n[i + 1] *= k; n[i + 2] *= k
  }
  for (let j = 0, i = 0; j < vertCount; j++, i += 3) {
    const k = 3 * baseIndex[j]
    refPos[i] = pos[k] * scale; refPos[i + 1] = pos[k + 1] * scale + dy; refPos[i + 2] = pos[k + 2] * scale
    refNorm[i] = n[k]; refNorm[i + 1] = n[k + 1]; refNorm[i + 2] = n[k + 2]
  }
  const pp = api.alloc(pos.length), tp = api.alloc(tris.length), bp = api.alloc(vertCount)
  const sp = api.alloc(pos.length), op = api.alloc(vertCount * 3), np = api.alloc(vertCount * 3)
  f32(pp, pos.length).set(pos)
  u32(tp, tris.length).set(tris)
  u32(bp, vertCount).set(baseIndex)
  f32(np, vertCount * 3).fill(9)
  api.finish_expand(pp, tp, tris.length / 3, bp, vertCount, welded, sp, op, np, scale, dy, 0)
  assert.ok(f32(np, vertCount * 3).every(v => v === 9), 'normals untouched when computeNormals=0')
  api.finish_expand(pp, tp, tris.length / 3, bp, vertCount, welded, sp, op, np, scale, dy, 1)
  const gotPos = f32(op, vertCount * 3), gotNorm = f32(np, vertCount * 3)
  for (let i = 0; i < vertCount * 3; i++) {
    assert.ok(Math.abs(gotPos[i] - refPos[i]) < 1e-6, `pos ${i}`)
    assert.ok(Math.abs(gotNorm[i] - refNorm[i]) < 1e-5, `norm ${i}`)
  }
})
