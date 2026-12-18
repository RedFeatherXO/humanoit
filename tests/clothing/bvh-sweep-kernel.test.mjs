import {test} from 'node:test'
import assert from 'node:assert/strict'
import {kernelsReady} from '../../src/body/kernels.js'
import {bodyColliders, gripCollider} from '../../src/clothing/cloth-contact.js'

// bvh_sweep (rust-kernels) must answer exactly like the JS sweep() in
// src/clothing/cloth-contact.js: same pruning, f64 face math, slide
// accumulation and early travel<=0 exit. It runs on the wide skin tree
// after a WASM refit and on local grip trees, whose referenced offsets
// refitFrom() scatters into WASM memory. Brute force over every
// triangle of the same tree is the reference; slide is a max and
// travel a min, so visit order cannot matter except for the early
// exit, which returns 0 either way (slide compared only if travel>0).
function fixture(W = 200, H = 100) {
  const pos = new Float32Array(W * H * 3), idx = []
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 3, a = x / W * Math.PI * 2, v = y / (H - 1)
    pos[i] = Math.sin(a) * (0.18 + 0.05 * Math.sin(v * 9))
    pos[i + 1] = v * 1.7
    pos[i + 2] = Math.cos(a) * (0.13 + 0.04 * Math.cos(v * 7))
  }
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W; x++) {
    const a = y * W + x, b = y * W + (x + 1) % W, c = a + W, d = b + W
    idx.push(a, c, b, b, c, d)
  }
  return {pos, idx: Uint32Array.from(idx)}
}
function brute(pos, idx, x, y, z, dx, dy, dz, margin, supportNormal) {
  let slide = 0, travel = 1
  for (let f = 0; f < idx.length; f += 3) {
    const j = 3 * idx[f], k = 3 * idx[f + 1], l = 3 * idx[f + 2]
    const bx = pos[k] - pos[j], by = pos[k + 1] - pos[j + 1], bz = pos[k + 2] - pos[j + 2]
    const cx = pos[l] - pos[j], cy = pos[l + 1] - pos[j + 1], cz = pos[l + 2] - pos[j + 2]
    const nx = by * cz - bz * cy, ny = bz * cx - bx * cz, nz = bx * cy - by * cx
    const inward = -(nx * dx + ny * dy + nz * dz)
    if (inward <= 1e-15) continue
    const rx = x - pos[j], ry = y - pos[j + 1], rz = z - pos[j + 2]
    const plane = rx * nx + ry * ny + rz * nz
    if (plane < 0 || plane > inward) continue
    const u = rx * (dy * cz - dz * cy) + ry * (dz * cx - dx * cz) + rz * (dx * cy - dy * cx)
    if (u < 0 || u > inward) continue
    const v = dx * (ry * bz - rz * by) + dy * (rz * bx - rx * bz) + dz * (rx * by - ry * bx)
    if (v < 0 || u + v > inward) continue
    const length = Math.sqrt(nx * nx + ny * ny + nz * nz)
    if (supportNormal) {
      const along = nx * supportNormal.x + ny * supportNormal.y + nz * supportNormal.z
      if (along > 0.75 * length) {
        slide = Math.max(slide, (inward - plane + margin * length) / along)
        continue
      }
    }
    travel = Math.min(travel, (plane - margin * length) / inward)
  }
  return {travel: travel <= 0 ? 0 : travel, slide}
}
function queries(pos, count, seed) {
  let s = seed
  const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
  const out = []
  for (let q = 0; q < count; q++) {
    const v = Math.floor(rnd() * (pos.length / 3)) * 3
    const px = pos[v], py = pos[v + 1], pz = pos[v + 2]
    const rl = Math.hypot(px, pz) || 1, nx = px / rl, nz = pz / rl
    const kind = q % 5
    out.push(
      kind === 0 ? [px - nx * 0.02, py, pz - nz * 0.02, nx * 0.05, (rnd() - 0.5) * 0.01, nz * 0.05, 0.00035, null]
      : kind === 1 ? [px - nx * 0.005, py, pz - nz * 0.005, nx * 0.02 - nz * 0.03, (rnd() - 0.5) * 0.02, nz * 0.02 + nx * 0.03, 0.00035, {x: -nx, y: 0, z: -nz}]
      : kind === 2 ? [px + nx * 0.02, py, pz + nz * 0.02, -nx * 0.05, 0, -nz * 0.05, 0, {x: nx, y: 0, z: nz}]
      : kind === 3 ? [px, py, pz, 0, 0, 0.05, 0.001, null]
      : [px * 3, py, pz * 3, nx * 0.01, 0.01, nz * 0.01, 0.001, null])
  }
  return out
}
function check(tree, pos, idx, qs, label) {
  let hits = 0, slides = 0
  for (const [i, query] of qs.entries()) {
    const a = tree.sweep(...query), slideA = tree.slide
    const b = brute(pos, idx, ...query)
    assert.equal(a, b.travel, `${label} travel query ${i}`)
    if (a > 0) assert.equal(slideA, b.slide, `${label} slide query ${i}`)
    if (a < 1) hits++
    if (slideA > 0) slides++
  }
  return {hits, slides}
}
class Box {
  constructor(min, max) { this.min = min; this.max = max }
  clone() { return new Box({...this.min}, {...this.max}) }
  expandByScalar(s) {
    this.min.x -= s; this.min.y -= s; this.min.z -= s
    this.max.x += s; this.max.y += s; this.max.z += s
    return this
  }
  containsBox(o) {
    return this.min.x <= o.min.x && this.min.y <= o.min.y && this.min.z <= o.min.z &&
      this.max.x >= o.max.x && this.max.y >= o.max.y && this.max.z >= o.max.z
  }
}

test('bvh_sweep matches brute force on the wide tree after WASM refit', async () => {
  const api = await kernelsReady
  assert.equal(typeof api.bvh_sweep, 'function')
  const {pos, idx} = fixture()
  const tree = bodyColliders({triangles: idx}, {positions: pos})[0].tree
  for (let i = 0; i < pos.length; i++) pos[i] *= 1.03
  tree.refit() // wide: positions/bounds resident, sweep in WASM
  const {hits, slides} = check(tree, pos, idx, queries(pos, 400, 42), 'wide')
  assert.ok(hits > 50, `expected blocked sweeps, got ${hits}`)
  assert.ok(slides > 0, 'expected slide lifts')
  assert.equal(tree.sweep(0, 0.5, 0, 0, 0, 0, 0.001, null), 1)
  assert.equal(tree.slide, 0)
})

test('bvh_sweep matches brute force on a local grip tree after moves', async () => {
  await kernelsReady
  const {pos, idx} = fixture(160, 90)
  const frame = {positions: pos}
  const box = new Box({x: -0.25, y: 0.4, z: -0.25}, {x: 0.25, y: 1.3, z: 0.25})
  const owner = {}
  const local = gripCollider({triangles: idx}, frame, box, owner)
  assert.ok(local && local.triangles.length < idx.length, 'local tree stays bounded')
  const qs = queries(pos, 300, 7)
  check(local, pos, local.triangles, qs, 'grip initial')
  // Skin moves; the same local tree refits from referenced offsets only.
  for (let i = 0; i < pos.length; i += 3) { pos[i] *= 1.02; pos[i + 1] += 0.001 }
  const again = gripCollider({triangles: idx}, frame, box, owner)
  assert.equal(again, local)
  const {hits} = check(local, pos, local.triangles, queries(pos, 300, 11), 'grip moved')
  assert.ok(hits > 20, `expected blocked sweeps, got ${hits}`)
  // Closest on the same WASM-resident local tree still answers.
  const mid = (45 * 160) * 3
  assert.ok(local.closest(pos[mid] * 1.01, pos[mid + 1], pos[mid + 2] * 1.01, 0.05, null))
})
