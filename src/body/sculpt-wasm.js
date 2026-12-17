import {kernelsWasmBase64} from './kernels-wasm.js'

// Rust/WASM port of sculpt() (rust-kernels/src/lib.rs). Loaded lazily;
// until ready (or on any failure) the JS implementation is used.
let api = null
let buffers = null
const KEYS = ['muscle','frame','thighLength','legLength','waist','chest','hips','depth','bust','seat','shoulders','thighs','knees','calves','ankles','footWidth','arch','upperArms','forearms','wrists','neckWidth']
if (typeof WebAssembly !== 'undefined' && typeof atob !== 'undefined') {
  WebAssembly.instantiate(Uint8Array.from(atob(kernelsWasmBase64), c => c.charCodeAt(0)), {})
    .then(({instance}) => { api = instance.exports })
    .catch(() => {})
}
export function sculptWasm(v, base, regions, u) {
  if (!api) return false
  const n = v.length / 3
  try {
    if (!buffers || buffers.n !== n) {
      const {alloc} = api
      buffers = {n, vp: alloc(n*3), bp: alloc(n*3), ap: alloc(n), lp: alloc(n), np: alloc(n), pp: alloc(KEYS.length), base: null, regions: null}
    }
    const F = (p, len) => new Float32Array(api.memory.buffer, p, len)
    if (buffers.base !== base) { F(buffers.bp, n*3).set(base); buffers.base = base }
    if (buffers.regions !== regions) {
      F(buffers.ap, n).set(regions.arms); F(buffers.lp, n).set(regions.legs); F(buffers.np, n).set(regions.neck)
      buffers.regions = regions
    }
    F(buffers.pp, KEYS.length).set(KEYS.map(k => u[k] ?? 0))
    F(buffers.vp, n*3).set(v)
    api.sculpt(buffers.vp, buffers.bp, buffers.ap, buffers.lp, buffers.np, buffers.pp, n)
    v.set(F(buffers.vp, n*3))
    return true
  } catch { api = null; return false }
}
