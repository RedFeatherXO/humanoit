import {kernelsWasmBase64} from './kernels-wasm.js'
// Shared Rust/WASM kernels (rust-kernels/src/lib.rs), lazy-loaded.
let api = null
if (typeof WebAssembly !== 'undefined' && typeof atob !== 'undefined') {
  WebAssembly.instantiate(Uint8Array.from(atob(kernelsWasmBase64), c => c.charCodeAt(0)), {})
    .then(({instance}) => { api = instance.exports })
    .catch(() => {})
}
export const kernels = () => api
export const f32 = (p, len) => new Float32Array(api.memory.buffer, p, len)
export const u32 = (p, len) => new Uint32Array(api.memory.buffer, p, len)
