// Morph blend kernel: out[i] = base[i] + sum_k weight[k]*delta[k][i]
#[no_mangle]
pub extern "C" fn morph_blend(base:*const f32,deltas:*const f32,weights:*const f32,out:*mut f32,n:usize,k:usize){
    unsafe{
        for i in 0..n{*out.add(i)=*base.add(i)}
        for j in 0..k{
            let w=*weights.add(j);
            if w==0.0{continue}
            let d=deltas.add(j*n);
            for i in 0..n{*out.add(i)+=w**d.add(i)}
        }
    }
}
#[no_mangle]
pub extern "C" fn alloc(n:usize)->*mut f32{
    let mut v=Vec::<f32>::with_capacity(n);
    let p=v.as_mut_ptr(); std::mem::forget(v); p
}
