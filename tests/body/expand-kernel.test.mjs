import {test} from 'node:test'
import assert from 'node:assert/strict'
import {kernelsReady, f32, u32} from '../../src/body/kernels.js'
import {expand} from '../../src/math/mesh.js'

// expand_gather (rust-kernels) must match the JS gather-expand in
// src/math/mesh.js expand() and the scaled restPositions variant in
// src/body/index.js, including repeated indices (UV seams) and the
// scale/dy form; the mesh.js wrapper must route larger typed maps
// through it while small/array inputs stay exact.
function reference(src, map, scale = 1, dy = 0) {
  const out = new Float32Array(map.length * 3)
  for (let i = 0, j = 0; i < map.length; i++, j += 3) {
    const k = 3 * map[i]
    out[j] = src[k] * scale
    out[j + 1] = src[k + 1] * scale + dy
    out[j + 2] = src[k + 2] * scale
  }
  return out
}

test('expand_gather matches JS expand incl. seams, scale and dy', async () => {
  const api = await kernelsReady
  assert.equal(typeof api.expand_gather, 'function')
  const verts = 5000, n = 6500 // above the wrapper threshold, with repeats
  const src = new Float32Array(verts * 3)
  for (let i = 0; i < src.length; i++) src[i] = Math.sin(i * .37) * 80
  const map = new Uint32Array(n)
  let v = 0
  for (let i = 0; i < n; i++) { map[i] = v; if (i % 5 !== 4 && v < verts - 1) v++ }
  // Raw kernel, plain and scaled (restPositions form: scale + Y offset).
  for (const [scale, dy] of [[1, 0], [0.01, 0], [0.00987, -1.234]]) {
    const ref = reference(src, map, scale, dy)
    const sp = api.alloc(src.length), mp = api.alloc(map.length), op = api.alloc(n * 3)
    f32(sp, src.length).set(src)
    u32(mp, map.length).set(map)
    api.expand_gather(sp, mp, op, n, scale, dy)
    const got = f32(op, n * 3)
    for (let i = 0; i < n * 3; i++)
      assert.ok(Math.abs(got[i] - ref[i]) < 1e-4, `kernel ${scale}/${dy} ${i}: ${got[i]} vs ${ref[i]}`)
  }
  // Wrapper: same map is above the WASM threshold, result must match,
  // and a second call with moved source reuses the resident map.
  const out = expand(src, map, new Float32Array(n * 3))
  const ref = reference(src, map)
  for (let i = 0; i < n * 3; i++)
    assert.ok(Math.abs(out[i] - ref[i]) < 1e-5, `wrapper ${i}`)
  src[1] += 2.5
  const ref2 = reference(src, map)
  expand(src, map, out)
  for (let i = 0; i < n * 3; i++)
    assert.ok(Math.abs(out[i] - ref2[i]) < 1e-5, `wrapper moved ${i}`)
  // Small and plain-array inputs keep the exact JS path.
  const small = new Float32Array([1, 2, 3, 4, 5, 6])
  assert.deepEqual([...expand(small, [1, 0, 1])], [4, 5, 6, 1, 2, 3, 4, 5, 6])
})
