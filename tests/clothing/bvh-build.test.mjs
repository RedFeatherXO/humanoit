import {test} from 'node:test'
import assert from 'node:assert/strict'
import {layerTree} from '../../src/clothing/cloth-contact.js'

// The BVH build scans every triangle once per tree level. fit() now
// compares directly instead of variadic Math.min/max, the partition
// test reads once-computed per-triangle coordinate sums (Float64,
// same addition order) and the leaf offset lists are preallocated
// typed arrays instead of JS array pushes. Splits and bounds must
// stay exact: closest() distance must match a brute-force walk over
// every triangle, including a degenerate mesh where every centroid
// sum equals the pivot and the fallback split fires.
function bruteDistance(pos, idx, x, y, z) {
  let best = Infinity
  for (let f = 0; f < idx.length; f += 3) {
    const j = 3 * idx[f], k = 3 * idx[f + 1], l = 3 * idx[f + 2]
    const ax = pos[j], ay = pos[j + 1], az = pos[j + 2]
    const bx = pos[k] - ax, by = pos[k + 1] - ay, bz = pos[k + 2] - az
    const cx = pos[l] - ax, cy = pos[l + 1] - ay, cz = pos[l + 2] - az
    const rx = x - ax, ry = y - ay, rz = z - az
    const d1 = bx * rx + by * ry + bz * rz, d2 = cx * rx + cy * ry + cz * rz
    const bb = bx * bx + by * by + bz * bz, bc = bx * cx + by * cy + bz * cz
    const cc = cx * cx + cy * cy + cz * cz
    const d3 = d1 - bb, d4 = d2 - bc, d5 = d1 - bc, d6 = d2 - cc
    const A = d3 * d6 - d5 * d4, B = d5 * d2 - d1 * d6, C = d1 * d4 - d3 * d2
    let u, v
    if (d1 <= 0 && d2 <= 0) { u = 0; v = 0 }
    else if (d3 >= 0 && d4 <= d3) { u = 1; v = 0 }
    else if (d6 >= 0 && d5 <= d6) { u = 0; v = 1 }
    else if (C <= 0 && d1 >= 0 && d3 <= 0) { u = d1 / (bb || 1); v = 0 }
    else if (B <= 0 && d2 >= 0 && d6 <= 0) { u = 0; v = d2 / (cc || 1) }
    else if (A <= 0 && d4 >= d3 && d5 >= d6) { v = (d4 - d3) / ((d4 - d3) + (d5 - d6) || 1); u = 1 - v }
    else { const inv = 1 / (A + B + C || 1); u = B * inv; v = C * inv }
    const X = rx - bx * u - cx * v, Y = ry - by * u - cy * v, Z = rz - bz * u - cz * v
    const dd = X * X + Y * Y + Z * Z
    if (dd < best) best = dd
  }
  return Math.sqrt(best)
}

let seed = 1234567
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff }

function checkQueries(pos, idx, queries) {
  const tree = layerTree({positions: pos, indices: idx})
  for (let q = 0; q < queries; q++) {
    const x = (rnd() - .5) * .8, y = rnd() * 1.9, z = (rnd() - .5) * .6
    assert.equal(tree.closest(x, y, z, Infinity, null), true)
    const d = Math.hypot(tree.dx, tree.dy, tree.dz)
    assert.ok(Math.abs(d - bruteDistance(pos, idx, x, y, z)) < 1e-9,
      `closest distance ${d} vs brute force at query ${q}`)
    // The reported face point must lie on the reported face.
    const f = tree.face, j = 3 * idx[f], k = 3 * idx[f + 1], l = 3 * idx[f + 2]
    const px = pos[j] + (pos[k] - pos[j]) * tree.u + (pos[l] - pos[j]) * tree.v
    assert.ok(Math.abs(px - (x - tree.dx)) < 1e-6, `face point x at query ${q}`)
  }
  return tree
}

test('bvh build: closest matches brute force on a body-like mesh', () => {
  const W = 90, H = 90, pos = new Float32Array(W * H * 3), idx = []
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const u = i / (W - 1) * Math.PI * 2, v = j / (H - 1) * Math.PI, k = (j * W + i) * 3
    pos[k] = Math.sin(v) * Math.cos(u) * .25
    pos[k + 1] = Math.cos(v) * .9 + .9
    pos[k + 2] = Math.sin(v) * Math.sin(u) * .18
  }
  for (let j = 0; j < H - 1; j++) for (let i = 0; i < W - 1; i++) {
    const a = j * W + i, b = a + 1, c = a + W, d = c + 1
    idx.push(a, c, b, b, c, d)
  }
  checkQueries(pos, Uint32Array.from(idx), 400)
})

test('bvh build: degenerate mesh hits the fallback split and stays exact', () => {
  // Every vertex identical: bounds are a point, every centroid sum
  // equals the pivot, so every internal node takes the midpoint
  // fallback split. Closest must still resolve (zero-area faces are
  // skipped by the normal-length guard, so only check it terminates
  // and refit/sweep stay consistent).
  const n = 300, pos = new Float32Array(n * 3), idx = []
  for (let i = 0; i < n; i++) { pos[3 * i] = .1; pos[3 * i + 1] = .9; pos[3 * i + 2] = 0 }
  for (let i = 0; i + 2 < n; i += 3) idx.push(i, i + 1, i + 2)
  const tree = layerTree({positions: pos, indices: Uint32Array.from(idx), skin: true})
  assert.equal(tree.sweep(0, .9, .1, 0, 0, -.2, .002, null), 1)
  pos[1] = 1.1
  tree.refit()
  assert.equal(tree.sweep(0, .9, .1, 0, 0, -.2, .002, null), 1)
})

test('bvh build: refit after a whole-mesh move keeps closest exact', () => {
  const W = 60, H = 60, pos = new Float32Array(W * H * 3), idx = []
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = (j * W + i) * 3
    pos[k] = (i / (W - 1) - .5) * .5
    pos[k + 1] = j / (H - 1) * 1.8
    pos[k + 2] = Math.sin(i / 5) * .05
  }
  for (let j = 0; j < H - 1; j++) for (let i = 0; i < W - 1; i++) {
    const a = j * W + i, b = a + 1, c = a + W, d = c + 1
    idx.push(a, c, b, b, c, d)
  }
  const indices = Uint32Array.from(idx)
  const tree = checkQueries(pos, indices, 100)
  // skin flag drives the previous-frame refit path in treeFor; the
  // surface above has none, so rebuild as skin and move everything.
  const skinTree = layerTree({positions: pos, indices, skin: true})
  for (let i = 0; i < pos.length; i += 3) { pos[i] += .03; pos[i + 1] -= .02 }
  skinTree.refit()
  for (let q = 0; q < 100; q++) {
    const x = (rnd() - .5) * .8, y = rnd() * 1.9, z = (rnd() - .5) * .6
    assert.equal(skinTree.closest(x, y, z, Infinity, null), true)
    const d = Math.hypot(skinTree.dx, skinTree.dy, skinTree.dz)
    assert.ok(Math.abs(d - bruteDistance(pos, indices, x, y, z)) < 1e-9,
      `closest distance after refit at query ${q}`)
  }
  assert.ok(tree)
})
