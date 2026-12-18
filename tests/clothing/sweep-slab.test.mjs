import {test} from 'node:test'
import assert from 'node:assert/strict'
import {bodyColliders} from '../../src/clothing/cloth-contact.js'

// sweep() prunes BVH nodes with an exact segment/box slab test on top
// of the segment AABB: a hit point lies on the segment
// (plane/inward in [0,1]) and inside the node box. Travel and slide
// must stay identical to walking every triangle.
function fixture() {
  const W = 120, H = 60, pos = new Float32Array(W * H * 3), idx = []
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
// Brute-force reference: same face math, no tree, no pruning. Slide is
// a max and travel a min over faces, so visit order cannot matter
// except for the early travel<=0 exit, which returns 0 either way;
// slide is only compared when travel > 0.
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

test('sweep slab pruning matches brute force exactly', () => {
  const {pos, idx} = fixture()
  const tree = bodyColliders({triangles: idx}, {positions: pos})[0].tree
  let s = 42
  const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
  let hits = 0, slides = 0
  for (let q = 0; q < 600; q++) {
    const v = Math.floor(rnd() * (pos.length / 3)) * 3
    const px = pos[v], py = pos[v + 1], pz = pos[v + 2]
    const rl = Math.hypot(px, pz) || 1, nx = px / rl, nz = pz / rl
    const kind = q % 5
    const query =
      kind === 0 ? [px - nx * 0.02, py, pz - nz * 0.02, nx * 0.05, (rnd() - 0.5) * 0.01, nz * 0.05, 0.00035, null]
      : kind === 1 ? [px - nx * 0.005, py, pz - nz * 0.005, nx * 0.02 - nz * 0.03, (rnd() - 0.5) * 0.02, nz * 0.02 + nx * 0.03, 0.00035, {x: -nx, y: 0, z: -nz}]
      : kind === 2 ? [px + nx * 0.02, py, pz + nz * 0.02, -nx * 0.05, 0, -nz * 0.05, 0, {x: nx, y: 0, z: nz}]
      : kind === 3 ? [px, py, pz, 0, 0, 0.05, 0.001, null] // axis-aligned
      : [px * 3, py, pz * 3, nx * 0.01, 0.01, nz * 0.01, 0.001, null] // miss
    const a = tree.sweep(...query), slideA = tree.slide
    const b = brute(pos, idx, ...query)
    assert.equal(a, b.travel, `travel query ${q}`)
    if (a > 0) assert.equal(slideA, b.slide, `slide query ${q}`)
    if (a < 1) hits++
    if (slideA > 0) slides++
  }
  assert.ok(hits > 100, `expected many blocked sweeps, got ${hits}`)
  assert.ok(slides > 0, `expected slide lifts, got ${slides}`)
  // Zero motion: no face can be entered.
  assert.equal(tree.sweep(0, 0.5, 0, 0, 0, 0, 0.001, null), 1)
  assert.equal(tree.slide, 0)
})
