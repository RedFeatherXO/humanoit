import {test} from 'node:test'
import assert from 'node:assert/strict'
import {kernelsReady} from '../../src/body/kernels.js'
import {bodyColliders} from '../../src/clothing/cloth-contact.js'

// bvh_closest (rust-kernels) must answer exactly like the JS closest()
// in src/clothing/cloth-contact.js: same traversal, f64 barycentric
// arithmetic and shared-edge tie-breaking. Positions/bounds live in
// WASM memory from the last refit: wide refits compute them there, a
// small-patch region refit patches the recomputed node bounds in.
function fixture() {
  const W = 200, H = 100, base = new Float32Array(W * H * 3), idx = []
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 3, a = x / W * Math.PI * 2, v = y / (H - 1)
    base[i] = Math.sin(a) * (0.18 + 0.05 * Math.sin(v * 9))
    base[i + 1] = v * 1.7
    base[i + 2] = Math.cos(a) * (0.13 + 0.04 * Math.cos(v * 7))
  }
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W; x++) {
    const a = y * W + x, b = y * W + (x + 1) % W, c = a + W, d = b + W
    idx.push(a, c, b, b, c, d)
  }
  return {W, H, base, idx: Uint32Array.from(idx)}
}
function queries(pos, count, seed) {
  let s = seed
  const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
  const out = []
  for (let q = 0; q < count; q++) {
    const v = Math.floor(rnd() * (pos.length / 3)) * 3
    out.push([pos[v] * 1.05 + (rnd() - 0.5) * 0.01,
      pos[v + 1] + (rnd() - 0.5) * 0.01,
      pos[v + 2] * 1.05 + (rnd() - 0.5) * 0.01])
  }
  return out
}
const snap = tree => [tree.face, tree.u, tree.v, tree.nx, tree.ny, tree.nz,
  tree.dx, tree.dy, tree.dz]

test('bvh_closest matches JS closest exactly after wide refit', async () => {
  const api = await kernelsReady
  assert.equal(typeof api.bvh_closest, 'function')
  const {base, idx} = fixture()
  // WASM tree: wide move + refit activates bvh_closest.
  const pos = base.slice()
  const tree = bodyColliders({triangles: idx}, {positions: pos})[0].tree
  for (let i = 0; i < pos.length; i++) pos[i] = base[i] * 1.03
  // JS reference: fresh tree on the moved geometry; closest before any
  // refit runs the JS loop.
  const ref2 = bodyColliders({triangles: idx}, {positions: pos.slice()})[0].tree
  tree.refit()
  let hits = 0
  for (const [x, y, z] of queries(pos, 500, 99)) {
    const a = tree.closest(x, y, z, 0.05, null)
    const b = ref2.closest(x, y, z, 0.05, null)
    assert.equal(a, b)
    if (a) { hits++; assert.deepEqual(snap(tree), snap(ref2)) }
  }
  assert.ok(hits > 400, `expected most queries to hit, got ${hits}`)
  // Limit miss and unlimited query agree too.
  assert.equal(tree.closest(5, 5, 5, 0.01, null), false)
  assert.equal(ref2.closest(5, 5, 5, 0.01, null), false)
  assert.equal(tree.closest(5, 5, 5, Infinity, null),
    ref2.closest(5, 5, 5, Infinity, null))
  assert.deepEqual(snap(tree), snap(ref2))
  // Excluded vertices stay on the JS loop and still answer.
  const v = 1234
  assert.ok(tree.closest(pos[3 * v], pos[3 * v + 1], pos[3 * v + 2], 0.05,
    new Set([v])))
  assert.ok(![idx[tree.face], idx[tree.face + 1], idx[tree.face + 2]].includes(v))
})

test('small-patch refit keeps WASM closest exact', async () => {
  await kernelsReady
  const {base, idx} = fixture()
  const pos = base.slice()
  const tree = bodyColliders({triangles: idx}, {positions: pos})[0].tree
  for (let i = 0; i < pos.length; i++) pos[i] = base[i] * 1.03
  tree.refit() // wide: WASM current
  // Move one vertex a little: region refit, bounds patched into WASM.
  const v = 50 * 200 + 10
  pos[3 * v] *= 1.2; pos[3 * v + 2] *= 1.2
  tree.refit()
  const ref = bodyColliders({triangles: idx}, {positions: pos.slice()})[0].tree
  for (const [x, y, z] of queries(pos, 200, 7)) {
    assert.equal(tree.closest(x, y, z, 0.05, null),
      ref.closest(x, y, z, 0.05, null))
    if (tree.face !== -1) assert.deepEqual(snap(tree), snap(ref))
  }
  // The moved vertex itself is found at its new place, not the stale one.
  assert.ok(tree.closest(pos[3 * v], pos[3 * v + 1], pos[3 * v + 2], 0.01, null))
  assert.ok(Math.hypot(tree.dx, tree.dy, tree.dz) < 0.001)
})

test('bvh_changed_box refit sequence matches JS closest exactly', async () => {
  const api = await kernelsReady
  assert.equal(typeof api.bvh_changed_box, 'function')
  const {base, idx} = fixture()
  // Two trees with identical topology (both built on base): one answers
  // through the WASM mirror, the other through the JS loop (an empty
  // exclude set forces it) on its JS bounds. A fresh tree on moved
  // geometry would have a different topology and legitimately resolve
  // shared-edge ties to a different face.
  const pos = base.slice(), posRef = base.slice()
  const tree = bodyColliders({triangles: idx}, {positions: pos})[0].tree
  const ref = bodyColliders({triangles: idx}, {positions: posRef})[0].tree
  const check = seed => {
    let hits = 0
    for (const [x, y, z] of queries(pos, 300, seed)) {
      assert.equal(tree.closest(x, y, z, 0.05, null),
        ref.closest(x, y, z, 0.05, new Set()))
      if (tree.face !== -1) { hits++; assert.deepEqual(snap(tree), snap(ref)) }
    }
    assert.ok(hits > 200, `expected most queries to hit, got ${hits}`)
  }
  const patch = (x0, y0, dx, dz) => {
    for (let y = y0; y < y0 + 8; y++) for (let x = x0; x < x0 + 8; x++) {
      const k = (y * 200 + x) * 3
      pos[k] += dx; pos[k + 2] += dz; posRef[k] += dx; posRef[k + 2] += dz
    }
  }
  const refitBoth = () => { tree.refit(); ref.refit() }
  // First refit is a small patch: WASM bounds were never synced, so
  // the patch path must copy them all once, not just visited nodes.
  patch(40, 30, 0.01, -0.008); refitBoth(); check(11)
  refitBoth(); check(12) // unchanged: scan only
  patch(150, 70, -0.012, 0.01); refitBoth(); check(13) // small again
  for (let i = 0; i < pos.length; i++) { pos[i] *= 1.04; posRef[i] *= 1.04 }
  refitBoth(); check(14) // wide
  patch(90, 50, 0.01, 0.01); refitBoth(); check(15) // small after wide
  // The moved patch is found at its new place, not the stale one.
  const v = 54 * 200 + 94
  assert.ok(tree.closest(pos[3 * v], pos[3 * v + 1], pos[3 * v + 2], 0.01, null))
  assert.ok(Math.hypot(tree.dx, tree.dy, tree.dz) < 0.001)
})
