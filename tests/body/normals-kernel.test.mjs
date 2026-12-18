import {test} from 'node:test'
import assert from 'node:assert/strict'
import {kernelsReady, f32, u32} from '../../src/body/kernels.js'
import {normals} from '../../src/math/mesh.js'

// vertex_normals (rust-kernels) must match the JS area-weighted normals
// in src/math/mesh.js, including degenerate triangles and isolated
// vertices (zero-length guard), and the mesh.js wrapper must route
// larger typed meshes through it while small/array inputs stay exact.
function reference(positions, triangles) {
  const out = new Float32Array(positions.length)
  for (let k = 0; k < triangles.length; k += 3) {
    const i = 3 * triangles[k], j = 3 * triangles[k + 1], l = 3 * triangles[k + 2]
    const ax = positions[j] - positions[i], ay = positions[j + 1] - positions[i + 1], az = positions[j + 2] - positions[i + 2]
    const bx = positions[l] - positions[i], by = positions[l + 1] - positions[i + 1], bz = positions[l + 2] - positions[i + 2]
    const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx
    out[i] += x; out[i + 1] += y; out[i + 2] += z
    out[j] += x; out[j + 1] += y; out[j + 2] += z
    out[l] += x; out[l + 1] += y; out[l + 2] += z
  }
  for (let i = 0; i < out.length; i += 3) {
    const x = out[i], y = out[i + 1], z = out[i + 2]
    const inv = 1 / (Math.sqrt(x * x + y * y + z * z) || 1)
    out[i] *= inv; out[i + 1] *= inv; out[i + 2] *= inv
  }
  return out
}

test('vertex_normals matches JS normals incl. degenerate and isolated vertices', async () => {
  const api = await kernelsReady
  assert.equal(typeof api.vertex_normals, 'function')
  const W = 40, H = 30, verts = W * H + 1 // last vertex isolated
  const pos = new Float32Array(verts * 3), tri = []
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 3
    pos[i] = x * .1; pos[i + 1] = y * .1; pos[i + 2] = Math.sin(x * .3) * Math.cos(y * .2)
  }
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
    const a = y * W + x
    tri.push(a, a + 1, a + W, a + 1, a + W + 1, a + W)
  }
  tri.push(0, 0, 1) // degenerate
  const tris = Uint32Array.from(tri)
  const ref = reference(pos, tris)
  const pp = api.alloc(pos.length), tp = api.alloc(tris.length), op = api.alloc(pos.length)
  f32(pp, pos.length).set(pos)
  u32(tp, tris.length).set(tris)
  api.vertex_normals(pp, tp, tris.length / 3, op, verts)
  const got = f32(op, pos.length)
  for (let i = 0; i < pos.length; i++)
    assert.ok(Math.abs(got[i] - ref[i]) < 1e-5, `kernel ${i}: ${got[i]} vs ${ref[i]}`)
  assert.deepEqual([...got.slice(-3)], [0, 0, 0], 'isolated vertex stays zero')
  // Wrapper: same mesh is above the WASM threshold, result must match too,
  // and a second call with moved positions reuses the resident indices.
  const out = normals(pos, tris, new Float32Array(pos.length))
  for (let i = 0; i < pos.length; i++)
    assert.ok(Math.abs(out[i] - ref[i]) < 1e-5, `wrapper ${i}`)
  pos[2] += .5
  const ref2 = reference(pos, tris)
  normals(pos, tris, out)
  for (let i = 0; i < pos.length; i++)
    assert.ok(Math.abs(out[i] - ref2[i]) < 1e-5, `wrapper moved ${i}`)
  // Small and plain-array inputs keep the exact JS path.
  const small = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])
  assert.deepEqual([...normals(small, [0, 1, 2])], [0, 0, 1, 0, 0, 1, 0, 0, 1])
})
