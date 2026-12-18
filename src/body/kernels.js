import {kernelsWasmBase64} from './kernels-wasm.js'
// Shared Rust/WASM kernels (rust-kernels/src/lib.rs), embedded as base64
// so no separate .wasm file or Rust toolchain is needed on any platform.
// There is deliberately no silent JS fallback: if the WASM cannot load,
// that is a hard, visible error instead of quietly running slower code.
let api = null
let failure = null
export const kernelsReady = (async () => {
  try {
    if (typeof WebAssembly === 'undefined') throw new Error('WebAssembly is not available in this browser.')
    const bytes = Uint8Array.from(atob(kernelsWasmBase64), c => c.charCodeAt(0))
    const {instance} = await WebAssembly.instantiate(bytes, {})
    api = instance.exports
    return api
  } catch (error) {
    failure = new Error(`Humanoit WASM kernels failed to load: ${error.message}. ` +
      'The editor cannot run correctly without them; use a current Chrome/Edge.')
    console.error(failure)
    if (typeof document !== 'undefined') {
      const banner = document.createElement('div')
      banner.setAttribute('role', 'alert')
      banner.style.cssText = 'position:fixed;inset:auto 1rem 1rem 1rem;z-index:9999;' +
        'background:#7f1d1d;color:#fff;padding:1rem;border-radius:.5rem;font:14px system-ui'
      banner.textContent = failure.message
      document.body?.append(banner)
    }
    throw failure
  }
})()
export const kernels = () => {
  if (failure) throw failure
  return api
}
export const f32 = (p, len) => new Float32Array(api.memory.buffer, p, len)
export const u32 = (p, len) => new Uint32Array(api.memory.buffer, p, len)
