import {test} from 'node:test'
import assert from 'node:assert/strict'
import {bodyColliders, gripCollider} from '../../src/clothing/cloth-contact.js'
import {bumpPositionsVersion} from '../../src/body/frame-version.js'

// Once-per-frame shortcut: a positions buffer with a registered pose
// version refits its skin tree once; repeat bodyColliders/gripCollider
// lookups at the same version skip the unchanged-vertex scan. A bump
// (the contract for in-place rewrites) refits again, and buffers with
// no version keep the scan that detects any rewrite.
function fixture() {
  const W = 60, H = 40, pos = new Float32Array(W * H * 3), idx = []
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 3, a = x / W * Math.PI * 2
    pos[i] = Math.sin(a) * 0.18
    pos[i + 1] = y / (H - 1) * 1.7
    pos[i + 2] = Math.cos(a) * 0.13
  }
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W; x++) {
    const a = y * W + x, b = y * W + (x + 1) % W, c = a + W, d = b + W
    idx.push(a, c, b, b, c, d)
  }
  return {pos, idx: Uint32Array.from(idx)}
}
// Move the whole skin 2m in +x: closest() near the old surface must
// stop hitting, and near the new surface must start hitting.
const nearOld = tree => tree.closest(0.19, 0.85, 0, 0.05)
const nearNew = tree => tree.closest(2.19, 0.85, 0, 0.05)
function shift(pos, dx) { for (let i = 0; i < pos.length; i += 3) pos[i] += dx }

test('versioned buffer refits once per version, again after a bump', () => {
  const {pos, idx} = fixture()
  const body = {triangles: idx}, frame = {positions: pos}
  bumpPositionsVersion(pos)
  const tree = bodyColliders(body, frame)[0].tree
  assert.ok(nearOld(tree) && !nearNew(tree))
  shift(pos, 2)
  // No bump: the documented contract says the buffer did not change,
  // so the repeat lookup serves the same tree without rescanning and
  // its bounds still prune queries near the shifted surface.
  assert.equal(bodyColliders(body, frame)[0].tree, tree)
  assert.ok(!nearNew(tree))
  bumpPositionsVersion(pos)
  assert.equal(bodyColliders(body, frame)[0].tree, tree)
  assert.ok(!nearOld(tree) && nearNew(tree))
})

test('unversioned buffer keeps the detecting scan', () => {
  const {pos, idx} = fixture()
  const body = {triangles: idx}, frame = {positions: pos}
  const tree = bodyColliders(body, frame)[0].tree
  assert.ok(nearOld(tree) && !nearNew(tree))
  shift(pos, 2)
  bodyColliders(body, frame)
  assert.ok(!nearOld(tree) && nearNew(tree))
})

test('gripCollider shares the version shortcut', () => {
  const {pos, idx} = fixture()
  const body = {triangles: idx}, frame = {positions: pos}
  bumpPositionsVersion(pos)
  const tree = bodyColliders(body, frame)[0].tree
  const box = {clone() { return this }, expandByScalar() { return this },
    containsBox() { return true }, min: {x: -1, y: 0, z: -1}, max: {x: 3, y: 2, z: 1}}
  assert.equal(gripCollider(body, frame, box), tree)
  shift(pos, 2)
  assert.equal(gripCollider(body, frame, box), tree)
  assert.ok(!nearNew(tree))
  bumpPositionsVersion(pos)
  assert.equal(gripCollider(body, frame, box), tree)
  assert.ok(!nearOld(tree) && nearNew(tree))
})
