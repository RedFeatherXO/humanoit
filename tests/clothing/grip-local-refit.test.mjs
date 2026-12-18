import {test} from 'node:test'
import assert from 'node:assert/strict'
import {bodyColliders, gripCollider, releaseGripCollider} from '../../src/clothing/cloth-contact.js'

// The bounded grip collider reuses its local tree across evaluates: the
// still-outside recheck runs over per-plane offset lists and only the
// patch vertices are copied in for the refit. Queries inside the grip
// box must stay identical to the full skin tree after the skin moves,
// after a buffer swap, and a face moving into range must rebuild.
function fixture() {
  const W = 120, H = 60, pos = new Float32Array(W * H * 3), idx = []
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 3, a = x / W * Math.PI * 2, v = y / (H - 1)
    pos[i] = Math.sin(a) * 0.18
    pos[i + 1] = v * 1.7
    pos[i + 2] = Math.cos(a) * 0.13
  }
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W; x++) {
    const a = y * W + x, b = y * W + (x + 1) % W, c = a + W, d = b + W
    idx.push(a, c, b, b, c, d)
  }
  return {pos, idx: Uint32Array.from(idx)}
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

test('grip collider local refit matches the full skin tree after moves', () => {
  const {pos, idx} = fixture()
  const frame = {positions: pos}
  const gripBody = {triangles: idx}, fullBody = {triangles: idx}, owner = {}
  const box = new Box({x: -0.1, y: 0.7, z: -0.2}, {x: 0.1, y: 0.9, z: 0.2})
  const queries = [
    [0, 0.8, 0.16], [0.05, 0.75, 0.12], [-0.08, 0.88, -0.1], [0.02, 0.72, -0.15],
  ]
  const check = (label) => {
    const local = gripCollider(gripBody, frame, box, owner)
    const full = bodyColliders(fullBody, frame)[0].tree
    assert.ok(local, label)
    assert.ok(local.triangles.length < idx.length, 'local tree stays bounded')
    for (const [x, y, z] of queries) {
      const a = local.closest(x, y, z, 0.01, null)
      const faceA = local.face, uA = local.u, vA = local.v
      const dxA = local.dx, dyA = local.dy, dzA = local.dz
      const b = full.closest(x, y, z, 0.01, null)
      assert.equal(a, b, `${label} closest hit ${x},${y},${z}`)
      if (a) {
        // Face offsets index different triangle lists; the closest
        // point itself must agree exactly.
        assert.equal(dxA, full.dx, `${label} dx`)
        assert.equal(dyA, full.dy, `${label} dy`)
        assert.equal(dzA, full.dz, `${label} dz`)
        assert.ok(faceA >= 0 && uA >= 0 && vA >= 0)
      }
      const sweepA = local.sweep(x, y, z, 0.01, -0.005, -0.02, 0.00035, null)
      const slideA = local.slide
      const sweepB = full.sweep(x, y, z, 0.01, -0.005, -0.02, 0.00035, null)
      assert.equal(sweepA, sweepB, `${label} sweep travel`)
      if (sweepA > 0) assert.equal(slideA, full.slide, `${label} sweep slide`)
    }
    return local
  }
  const first = check('initial')
  // Whole skin moves a little (body slider): same local tree, refitted.
  for (let i = 0; i < pos.length; i += 3) { pos[i] += 0.001; pos[i + 1] -= 0.0005 }
  assert.equal(check('moved'), first)
  // Unchanged frame: still the same tree.
  assert.equal(check('unchanged'), first)
  // Buffer swap with moved patch vertices (authored -> dynamics).
  frame.positions = pos.slice()
  for (let i = 0; i < frame.positions.length; i += 3) frame.positions[i + 2] += 0.002
  assert.equal(check('buffer swap'), first)
  releaseGripCollider(owner)
})

test('grip collider rebuilds when excluded skin moves into range', () => {
  const frame = {positions: new Float32Array([
    0, 0, 0.04, 0, 1, 0.04, 1, 0, 0.04,
    0, 0, 0.25, 0, 1, 0.25, 1, 0, 0.25,
  ])}
  const body = {triangles: new Uint32Array([0, 1, 2, 3, 4, 5])}, owner = {}
  const box = new Box({x: 0.08, y: 0.47, z: 0}, {x: 0.12, y: 0.55, z: 0.1})
  const initial = gripCollider(body, frame, box, owner)
  assert.equal(initial.triangles.length, 3)
  assert.ok(Math.abs(initial.sweep(0.1, 0.5, 0, 0, 0, 0.1, 0) - 0.4) < 1e-6)
  // Excluded face moves away: reuse. Moves into the box: rebuild.
  for (let k = 11; k < 18; k += 3) frame.positions[k] = 0.54
  assert.equal(gripCollider(body, frame, box, owner), initial)
  for (let k = 11; k < 18; k += 3) frame.positions[k] = 0.02
  const rebuilt = gripCollider(body, frame, box, owner)
  assert.notEqual(rebuilt, initial)
  assert.ok(Math.abs(rebuilt.sweep(0.1, 0.5, 0, 0, 0, 0.1, 0) - 0.2) < 1e-6)
  releaseGripCollider(owner)
})
