import {test} from 'node:test'
import assert from 'node:assert/strict'
import {kernelsReady, f32, u32} from '../../src/body/kernels.js'
import {bodyColliders} from '../../src/clothing/cloth-contact.js'

// bvh_refit (rust-kernels) must produce bit-identical bounds to the
// JS full refit in src/clothing/cloth-contact.js: leaf bounds are
// min/max over the leaf's unique vertex offsets, internal nodes
// merge their children bottom-up.
test('bvh_refit matches JS refit bounds exactly', async () => {
  const api = await kernelsReady
  assert.equal(typeof api.bvh_refit, 'function')
  const V = 20000, L = 6000, count = 2 * L - 1
  let s = 7
  const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
  const pos = new Float32Array(V * 3).map(() => rnd() * 2 - 1)
  const leafOffsets = new Uint32Array(L * 8)
  const leafSpans = new Uint32Array(L + 1)
  const leafNodes = new Uint32Array(L)
  const left = new Int32Array(count), right = new Int32Array(count)
  const leafIndex = new Int32Array(count).fill(-1)
  for (let i = 0; i < L * 8; i++) leafOffsets[i] = Math.floor(rnd() * V) * 3
  for (let i = 0; i <= L; i++) leafSpans[i] = i * 8
  for (let n = 0; n < count; n++) {
    if (2 * n + 2 < count) { left[n] = 2 * n + 1; right[n] = 2 * n + 2 }
    else {
      left[n] = -(n - (L - 1)); right[n] = n - (L - 1) + 1
      leafIndex[n] = n - (L - 1); leafNodes[leafIndex[n]] = n
    }
  }
  const ref = new Float32Array(6 * count)
  for (let node = count - 1; node >= 0; node--) {
    const off = 6 * node, a = left[node]
    if (a <= 0) {
      const leaf = leafIndex[node]
      let x = Infinity, y = x, z = x, X = -x, Y = -x, Z = -x
      for (let i = leafSpans[leaf]; i < leafSpans[leaf + 1]; i++) {
        const v = leafOffsets[i], vx = pos[v], vy = pos[v + 1], vz = pos[v + 2]
        if (vx < x) x = vx; if (vx > X) X = vx
        if (vy < y) y = vy; if (vy > Y) Y = vy
        if (vz < z) z = vz; if (vz > Z) Z = vz
      }
      ref[off] = x; ref[off + 1] = y; ref[off + 2] = z
      ref[off + 3] = X; ref[off + 4] = Y; ref[off + 5] = Z
    } else {
      const b = right[node]
      for (let k = 0; k < 3; k++) {
        ref[off + k] = Math.min(ref[6 * a + k], ref[6 * b + k])
        ref[off + 3 + k] = Math.max(ref[6 * a + 3 + k], ref[6 * b + 3 + k])
      }
    }
  }
  const pp = api.alloc(pos.length), lop = api.alloc(leafOffsets.length)
  const lsp = api.alloc(leafSpans.length), lip = api.alloc(count)
  const lp = api.alloc(count), rp = api.alloc(count), bp = api.alloc(6 * count)
  f32(pp, pos.length).set(pos)
  u32(lop, leafOffsets.length).set(leafOffsets)
  u32(lsp, leafSpans.length).set(leafSpans)
  u32(lip, count).set(leafIndex)
  u32(lp, count).set(left)
  u32(rp, count).set(right)
  api.bvh_refit(pp, lop, lsp, lip, lp, rp, bp, count)
  assert.deepEqual([...f32(bp, 6 * count)], [...ref])
})

// Integration: a tree large enough for the WASM path keeps answering
// closest() correctly after a wide move forces a full refit.
test('large cloth tree refits and answers closest after wide move', async () => {
  await kernelsReady
  const W = 200, H = 100, base = new Float32Array(W * H * 3), idx = []
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 3, a = x / W * Math.PI * 2, v = y / (H - 1)
    base[i] = Math.sin(a) * 0.2; base[i + 1] = v * 1.7; base[i + 2] = Math.cos(a) * 0.15
  }
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W; x++) {
    const a = y * W + x, b = y * W + (x + 1) % W, c = a + W, d = b + W
    idx.push(a, c, b, b, c, d)
  }
  const pos = base.slice()
  const tree = bodyColliders({triangles: Uint32Array.from(idx)}, {positions: pos})[0].tree
  for (let i = 0; i < pos.length; i++) pos[i] = base[i] * 1.05
  tree.refit()
  // Query just outside a known vertex; the hit must be near it.
  const v = (50 * W + 10) * 3
  assert.ok(tree.closest(pos[v] * 1.02, pos[v + 1], pos[v + 2] * 1.02, 0.05, null))
  assert.ok(Math.hypot(tree.dx, tree.dy, tree.dz) < 0.01)
})
