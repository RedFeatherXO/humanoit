// Blend morph deltas: out = base + sum_k weights[k] * deltas[k]
// deltas laid out as [k][n], weights length k, base/out length n.
#[no_mangle]
pub extern "C" fn blend(base: *const f32, deltas: *const f32, weights: *const f32, out: *mut f32, n: usize, k: usize) {
    unsafe {
        let base = std::slice::from_raw_parts(base, n);
        let out = std::slice::from_raw_parts_mut(out, n);
        out.copy_from_slice(base);
        for j in 0..k {
            let w = *weights.add(j);
            if w == 0.0 { continue; }
            let d = std::slice::from_raw_parts(deltas.add(j * n), n);
            for i in 0..n { out[i] += w * d[i]; }
        }
    }
}
#[no_mangle]
pub extern "C" fn alloc(n: usize) -> *mut f32 {
    let mut v = Vec::<f32>::with_capacity(n);
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}
