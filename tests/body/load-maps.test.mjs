import {test} from 'node:test'
import assert from 'node:assert/strict'
import {gzipSync} from 'node:zlib'
import {topology} from '../../src/math/mesh.js'
import {makeRegions} from '../../src/body/regions.js'
import {readEpic} from '../../src/epic/archive.js'

// The body/epic load path used TypedArray.from(src, callback) for its
// big maps (triangles, anchor, region masks, welded indices, region
// expands). That form runs the iterator protocol per element and
// measured ~60x slower than plain loops at body size in Node, so the
// load path now uses loops. These tests pin the loop results to the
// exact values the callback forms produced, plus topology() winding
// order after its counting/cursor rewrite.
function topologyReference(n, triangles) {
  const offsets = new Uint32Array(n + 1)
  for (let k = 0; k < triangles.length; k++) offsets[triangles[k] + 1] += 2
  for (let i = 1; i <= n; i++) offsets[i] += offsets[i - 1]
  const neighbors = new Uint32Array(offsets[n]), cursor = offsets.slice()
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i], b = triangles[i + 1], c = triangles[i + 2]
    neighbors[cursor[a]++] = b; neighbors[cursor[a]++] = c
    neighbors[cursor[b]++] = c; neighbors[cursor[b]++] = a
    neighbors[cursor[c]++] = a; neighbors[cursor[c]++] = b
  }
  return {offsets, neighbors}
}

test('topology matches the reference winding order', () => {
  const W = 30, H = 25, n = W * H + 1, tri = [] // last vertex isolated
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
    const a = y * W + x
    tri.push(a, a + 1, a + W, a + 1, a + W + 1, a + W)
  }
  tri.push(0, 0, 1) // degenerate
  const triangles = Uint32Array.from(tri)
  const got = topology(n, triangles), ref = topologyReference(n, triangles)
  assert.deepEqual([...got.offsets], [...ref.offsets])
  assert.deepEqual([...got.neighbors], [...ref.neighbors])
  assert.equal(got.offsets[n], got.offsets[n - 1]) // isolated vertex: no neighbors
})

test('makeRegions expands regions through baseIndex exactly', () => {
  const verts = 64
  const base = new Float32Array(verts * 3)
  for (let i = 0; i < verts; i++) {
    base[i * 3] = (i % 8) * 4 - 14
    base[i * 3 + 1] = i * 2.7
    base[i * 3 + 2] = Math.sin(i) * 8
  }
  const weights = new Float32Array(verts * 8).fill(.125)
  const jointIds = new Uint16Array(verts * 8)
  for (let i = 0; i < jointIds.length; i++) jointIds[i] = i % 127
  const baseIndex = Uint32Array.from({length: 90}, (_, i) => (i * 7) % verts) // seam repeats
  const {map, regions} = makeRegions({base, weights, jointIds, baseIndex})
  for (const name of Object.keys(map)) {
    const ref = Float32Array.from(baseIndex, i => map[name][i])
    assert.deepEqual([...regions[name]], [...ref], name)
  }
})

test('readEpic load maps match the callback-form values', async () => {
  const vertexCount = 8
  const quads = new Uint32Array([0, 1, 2, 3, 1, 4, 5, 2])
  const baseIndex = new Uint32Array([0, 1, 2, 3, 2, 4, 5, 6]) // seam repeat of 2
  const base = new Float32Array(vertexCount * 3)
  for (let i = 0; i < base.length; i++) base[i] = i * 1.5 - 10
  const masks = new Uint8Array(2 * vertexCount)
  for (let i = 0; i < masks.length; i++) masks[i] = (i * 37) % 256
  const offsets = new Uint32Array(vertexCount + 1)
  for (let i = 0; i <= vertexCount; i++) offsets[i] = i * 2
  const jointIds = new Uint16Array(vertexCount * 2)
  const weights = new Float32Array(vertexCount * 2)
  for (let i = 0; i < vertexCount * 2; i++) { jointIds[i] = i % 5; weights[i] = .5 }
  const arrays = {
    quads: ['u4', quads], baseIndex: ['u4', baseIndex], base: ['f4', base],
    masks: ['u1', masks], offsets: ['u4', offsets],
    jointIds: ['u2', jointIds], weights: ['f4', weights],
  }
  const meta = {version: 1, vertexCount, regionNames: ['head', 'legs'], arrays: {}}
  let at = 0
  const parts = []
  for (const [key, [type, arr]] of Object.entries(arrays)) {
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength)
    meta.arrays[key] = [type, at, arr.length]
    parts.push(bytes)
    at += bytes.length
    const pad = (4 - (at % 4)) % 4
    if (pad) { parts.push(new Uint8Array(pad)); at += pad }
  }
  const json = new TextEncoder().encode(JSON.stringify(meta))
  const start = 8 + ((json.length + 3) & ~3)
  const raw = new Uint8Array(start + at)
  const view = new DataView(raw.buffer)
  view.setUint32(0, 0x46524d41)
  view.setUint32(4, json.length, true)
  raw.set(json, 8)
  let pos = start
  for (const part of parts) { raw.set(part, pos); pos += part.length }
  const data = await readEpic({bytes: gzipSync(raw)})
  assert.deepEqual([...data.indices], [0, 1, 2, 0, 2, 3, 1, 4, 5, 1, 5, 2])
  assert.deepEqual([...data.triangles],
    [...Uint32Array.from(data.indices, i => baseIndex[i])])
  assert.deepEqual([...data.anchor], [...Float32Array.from(base, x => x * .01)])
  for (const [k, name] of meta.regionNames.entries()) {
    const ref = Float32Array.from(
      masks.subarray(k * vertexCount, (k + 1) * vertexCount), w => w / 255)
    assert.deepEqual([...data.regions[name]], [...ref], name)
  }
  const topo = topologyReference(vertexCount, data.triangles)
  assert.deepEqual([...data.topology.offsets], [...topo.offsets])
  assert.deepEqual([...data.topology.neighbors], [...topo.neighbors])
})
