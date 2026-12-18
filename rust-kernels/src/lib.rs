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

fn smooth(a:f32,b:f32,x:f32)->f32{let t=((x-a)/(b-a)).clamp(0.0,1.0);t*t*(3.0-2.0*t)}
fn bell(x:f32,c:f32,r:f32)->f32{smooth(r,0.0,(x-c).abs())}
const AXIS_X:[f32;32]=[18.,18.,18.,17.9,17.7,17.5,17.3,17.1,16.7,16.4,16.2,16.,15.8,15.5,14.9,14.1,13.2,12.6,12.2,11.9,11.7,11.5,11.2,11.,10.8,10.6,10.3,10.4,10.5,10.5,10.4,10.1];
const AXIS_Z:[f32;32]=[-5.2,-5.2,-5.2,-6.1,-6.5,-6.8,-6.8,-6.8,-6.9,-6.9,-6.9,-6.9,-6.7,-6.5,-6.1,-5.1,-4.,-3.2,-2.4,-1.7,-1.1,-0.8,-0.1,0.3,0.8,1.3,1.6,1.3,0.7,0.4,0.4,0.6];
const LONG_CALF:[f32;32]=[0.,0.,4.8,8.4,9.2,0.1,-6.2,-7.6,-6.2,-4.1,-1.4,1.,2.5,4.5,6.5,5.1,-1.1,-7.2,-6.1,-2.6,0.9,3.1,4.4,2.5,0.1,0.,0.,0.,0.,0.,0.,0.];
fn cubic(ring:&[f32;32],y:f32)->f32{
    let s=((y-2.0)/3.0).clamp(1.0,ring.len() as f32-2.001);
    let k=s.floor() as usize; let t=s-k as f32;
    let (a,b,c,d)=(ring[k-1],ring[k],ring[k+1],ring[k+2]);
    b+0.5*t*(c-a+t*(2.0*a-5.0*b+4.0*c-d+t*(3.0*(b-c)+d-a)))
}
// params: muscle,frame,thighLength,legLength,waist,chest,hips,depth,bust,seat,
// shoulders,thighs,knees,calves,ankles,footWidth,arch,upperArms,forearms,wrists,neckWidth
#[no_mangle]
pub extern "C" fn sculpt(v:*mut f32,base:*const f32,arms:*const f32,legs:*const f32,neck:*const f32,p:*const f32,n:usize){
    unsafe{
        let u=|i:usize|*p.add(i);
        let (m,f)=(u(0),u(1));
        let calf_fit=smooth(0.05,0.68,-u(2))*smooth(0.05,0.79,u(3));
        for j in 0..n{
            let i=j*3;
            let (bx,by,bz)=(*base.add(i),*base.add(i+1),*base.add(i+2));
            let x=bx.abs(); let y=by; let z=bz;
            let sign=if bx<0.0{-1.0}else{1.0};
            let (xx,yy,zz)=(*v.add(i)*sign,*v.add(i+1),*v.add(i+2));
            let arm=*arms.add(j); let leg=*legs.add(j); let torso=1.0-arm;
            let (mut dx,mut dy,mut dz)=(0.0f32,0.0f32,0.0f32);
            if y>68.0&&y<149.0&&torso>0.001{
                let waist=bell(y,112.,18.5); let rib=bell(y,129.,17.); let pelvis=bell(y,90.,20.);
                let bust=bell(y,128.7,10.4)*bell(x,8.2,9.4)*smooth(6.4,12.2,z);
                let hip=pelvis*smooth(5.,16.5,x);
                let back=bell(y,91.,16.)*smooth(-2.,-10.,z);
                let cross=smooth(74.,94.,y)*smooth(149.,135.,y);
                let chest=0.166*u(5)+0.067*m;
                let underarm=bell(x,19.6,7.8)*bell(y,130.4,9.2)*bell(z,-2.2,13.4);
                let inset=0.48*smooth(-0.17,-0.73,u(10))*underarm*chest.max(0.0);
                dx+=torso*(xx*(u(4)*0.235*waist+(chest-inset)*rib)+hip*2.89*u(6));
                dz+=torso*((zz-1.5)*(0.18*u(4)*waist+0.102*u(5)*rib+0.187*u(7)*cross)
                    +4.28*bust*(u(8)-0.22*f)-3.65*back*u(9)+0.84*m*rib*smooth(6.,12.,z));
                dy+=torso*bust*(0.48*u(8)+0.44*m);
            }
            if y<94.0&&leg>0.001{
                let thigh=bell(y,69.,23.); let knee=bell(y,49.,12.);
                let calf=bell(y,32.8,17.7); let ankle=bell(y,11.,13.);
                let cx=cubic(&AXIS_X,y); let cz=cubic(&AXIS_Z,y);
                let w=(0.24*u(11)+0.111*m)*thigh+0.158*u(12)*knee
                    +(0.264*u(13)+0.119*m)*calf+0.161*u(14)*ankle*smooth(3.,8.,y);
                dx+=leg*(xx-cx)*(w+0.01*calf_fit*cubic(&LONG_CALF,y));
                dz+=leg*(zz-cz)*w;
                if y<14.0{
                    let fx=18.8+0.069*(z+5.0);
                    dx+=leg*(xx-fx)*(0.166*u(15)-0.031*u(16))*smooth(12.,4.,y);
                    dy+=leg*1.18*u(16)*bell(z,1.,7.75)*smooth(22.,15.,x)*smooth(8.,1.,y);
                }
            }
            if arm>0.001&&x>10.0{
                let upper=(xx-17.6)*0.67-(yy-141.94)*0.741+(zz+3.22)*0.054;
                let lower=(xx-34.8)*0.712-(yy-122.92)*0.43+(zz+1.85)*0.558;
                let biceps=arm*(bell(upper,13.9,15.2)*(0.261*u(17)+0.17*m)
                    +(0.077*m+0.039*u(10))*bell(x,20.,9.));
                let forearm=arm*(bell(lower,10.,14.)*(0.209*u(18)+0.119*m)+0.156*u(19)*bell(x,53.,6.));
                dx+=biceps*(xx-17.6-0.67*upper)+forearm*(xx-34.8-0.712*lower);
                dy+=biceps*(yy-141.94+0.741*upper)+forearm*(yy-122.92+0.43*lower);
                dz+=biceps*(zz+3.22-0.054*upper)+forearm*(zz+1.85-0.558*lower);
            }
            if y>138.0&&x<12.0{
                let nk=*neck.add(j)*(0.186*u(20)+0.051*m);
                dx+=xx*nk; dz+=(zz-0.68)*nk;
            }
            *v.add(i)=sign*(xx+dx); *v.add(i+1)=yy+dy; *v.add(i+2)=zz+dz;
        }
    }
}

#[no_mangle]
pub extern "C" fn skin(input:*const f32,weights:*const f32,joints:*const u32,m:*const f32,out:*mut f32,n:usize){
    unsafe{
        for v in 0..n{
            let (x,y,z)=(*input.add(v*3),*input.add(v*3+1),*input.add(v*3+2));
            let (mut xx,mut yy,mut zz)=(0.0f32,0.0f32,0.0f32);
            for i in v*8..v*8+8{
                let w=*weights.add(i);
                if w<=1e-5{break}
                let mm=(*joints.add(i) as usize)*12;
                xx+=w*(*m.add(mm)*x+*m.add(mm+1)*y+*m.add(mm+2)*z+*m.add(mm+3));
                yy+=w*(*m.add(mm+4)*x+*m.add(mm+5)*y+*m.add(mm+6)*z+*m.add(mm+7));
                zz+=w*(*m.add(mm+8)*x+*m.add(mm+9)*y+*m.add(mm+10)*z+*m.add(mm+11));
            }
            *out.add(v*3)=xx;*out.add(v*3+1)=yy;*out.add(v*3+2)=zz;
        }
    }
}
#[no_mangle]
pub extern "C" fn packed_apply(coeff:*const f32,scales:*const f32,offsets:*const u32,ranges:*const u32,start:*const u32,values:*const f32,out:*mut f32,rows:usize,from:usize){
    unsafe{
        for row in 0..rows{
            let c=*coeff.add(row);
            if c==0.0{continue}
            let j=row+from;
            let weight=c**scales.add(j);
            let mut at=*start.add(j) as usize;
            let mut i=*offsets.add(j) as usize;
            let end_off=*offsets.add(j+1) as usize;
            while i<end_off{
                let end=*ranges.add(i+1) as usize;
                let mut q=*ranges.add(i) as usize;
                while q<end{*out.add(q)+=*values.add(at)*weight;at+=1;q+=1}
                i+=2;
            }
        }
    }
}

// Fused finish step of body evaluate(): expand welded positions through
// base_index (with scale/dy) and, when asked, compute area-weighted
// vertex normals over the welded triangles and expand those too. This
// was three JS passes over ~74k welded / ~147k triangles on every
// slider evaluate; one WASM pass plus memcpy in/out replaces them.
#[no_mangle]
pub extern "C" fn finish_expand(pos:*const f32,tri:*const u32,tri_count:usize,base_index:*const u32,vert_count:usize,welded_count:usize,scratch:*mut f32,out_pos:*mut f32,out_norm:*mut f32,scale:f32,dy:f32,compute_normals:u32){
    unsafe{
        for j in 0..vert_count{
            let k=(*base_index.add(j) as usize)*3; let i=j*3;
            *out_pos.add(i)=*pos.add(k)*scale;
            *out_pos.add(i+1)=*pos.add(k+1)*scale+dy;
            *out_pos.add(i+2)=*pos.add(k+2)*scale;
        }
        if compute_normals==0{return}
        for i in 0..welded_count*3{*scratch.add(i)=0.0}
        for t in 0..tri_count{
            let a=(*tri.add(t*3) as usize)*3;
            let b=(*tri.add(t*3+1) as usize)*3;
            let c=(*tri.add(t*3+2) as usize)*3;
            let (x,y,z)=(*pos.add(b)-*pos.add(a),*pos.add(b+1)-*pos.add(a+1),*pos.add(b+2)-*pos.add(a+2));
            let (xx,yy,zz)=(*pos.add(c)-*pos.add(a),*pos.add(c+1)-*pos.add(a+1),*pos.add(c+2)-*pos.add(a+2));
            let (dx,dy2,dz)=(y*zz-z*yy,z*xx-x*zz,x*yy-y*xx);
            for k in [a,b,c]{
                *scratch.add(k)+=dx;*scratch.add(k+1)+=dy2;*scratch.add(k+2)+=dz;
            }
        }
        for i in (0..welded_count*3).step_by(3){
            let (nx,ny,nz)=(*scratch.add(i),*scratch.add(i+1),*scratch.add(i+2));
            let len=(nx*nx+ny*ny+nz*nz).sqrt();
            let k=1.0/if len==0.0{1.0}else{len};
            *scratch.add(i)=nx*k;*scratch.add(i+1)=ny*k;*scratch.add(i+2)=nz*k;
        }
        for j in 0..vert_count{
            let k=(*base_index.add(j) as usize)*3; let i=j*3;
            *out_norm.add(i)=*scratch.add(k);
            *out_norm.add(i+1)=*scratch.add(k+1);
            *out_norm.add(i+2)=*scratch.add(k+2);
        }
    }
}

// Crease fairing passes of body evaluate() (src/body/creases.js fair()):
// 18 Jacobi smoothing passes over the active (masked) vertices, each
// blended towards the mean of its welded neighbours. Was a scattered
// JS loop over thousands of active vertices, run up to twice per
// evaluate; indices/coords/offsets are static, only blends change.
#[no_mangle]
pub extern "C" fn fair_passes(verts:*mut f32,indices:*const u32,coords:*const u32,offsets:*const u32,blends:*const f32,temp:*mut f32,active:usize,passes:usize){
    unsafe{
        for _ in 0..passes{
            for i in 0..active{
                let start=*offsets.add(i) as usize;
                let end=*offsets.add(i+1) as usize;
                let j=*indices.add(i) as usize;
                let (mut x,mut y,mut z)=(0.0f32,0.0f32,0.0f32);
                for k in start..end{
                    let a=*coords.add(k) as usize;
                    x+=*verts.add(a);y+=*verts.add(a+1);z+=*verts.add(a+2);
                }
                let w=*blends.add(i);
                let r=if end>start{w/((end-start) as f32)}else{0.0};
                *temp.add(3*i)=*verts.add(j)*(1.0-w)+x*r;
                *temp.add(3*i+1)=*verts.add(j+1)*(1.0-w)+y*r;
                *temp.add(3*i+2)=*verts.add(j+2)*(1.0-w)+z*r;
            }
            for i in 0..active{
                let j=*indices.add(i) as usize;
                *verts.add(j)=*temp.add(3*i);
                *verts.add(j+1)=*temp.add(3*i+1);
                *verts.add(j+2)=*temp.add(3*i+2);
            }
        }
    }
}

// Sparse corrective NN of body evaluate() (src/body/rig.js state()):
// hidden[row[i]] += features[col[i]] * data[i], then ReLU. Was a
// scattered JS loop over every nonzero (750 features -> 3000 hidden)
// on each correctives evaluate; row/col/data are static, only the
// 750 features change per call.
#[no_mangle]
pub extern "C" fn sparse_relu(features:*const f32,row:*const u32,col:*const u32,data:*const f32,hidden:*mut f32,nnz:usize,hidden_len:usize){
    unsafe{
        // Entries are sorted by row once at setup (rig.js), so each
        // hidden unit accumulates in a register instead of scattered
        // read-modify-writes; rows without entries stay zero.
        for i in 0..hidden_len{*hidden.add(i)=0.0}
        let mut i=0usize;
        while i<nnz{
            let r=*row.add(i) as usize;
            let mut acc=0.0f32;
            while i<nnz&&*row.add(i) as usize==r{
                acc+=*features.add(*col.add(i) as usize)**data.add(i);
                i+=1;
            }
            *hidden.add(r)=if acc<0.0{0.0}else{acc};
        }
    }
}


// BVH refit of cloth contact (src/clothing/cloth-contact.js refit()):
// every leaf bounds from its unique vertex offsets, then internal
// nodes merged bottom-up (parents are numbered before children, so
// reverse order visits children first). Was a JS loop over ~49k
// nodes on every wide body evaluate; topology arrays are static,
// only positions change per call. Bounds are bit-identical to the
// JS refit: same min/max over the same vertex set.
#[no_mangle]
pub extern "C" fn bvh_refit(pos:*const f32,leaf_offsets:*const u32,leaf_spans:*const u32,leaf_index:*const i32,left:*const i32,right:*const i32,bounds:*mut f32,count:usize){
    // One reverse pass over the preorder node ids (children always
    // follow their parent): leaves fit and internal nodes merge in
    // the same pass instead of fitting every leaf first and merging
    // in a second one. Branch min/max, not f32::min/max: on wasm32
    // those lower to NaN-check sequences and measured ~2x slower
    // here; the branch form also matches the JS refit exactly
    // (a NaN vertex is ignored by both comparisons).
    unsafe{
        for node in (0..count).rev(){
            let a=*left.add(node);
            let off=6*node;
            if a<=0{
                let leaf=*leaf_index.add(node) as usize;
                let start=*leaf_spans.add(leaf) as usize;
                let end=*leaf_spans.add(leaf+1) as usize;
                let (mut x,mut y,mut z)=(f32::INFINITY,f32::INFINITY,f32::INFINITY);
                let (mut xx,mut yy,mut zz)=(f32::NEG_INFINITY,f32::NEG_INFINITY,f32::NEG_INFINITY);
                for i in start..end{
                    let v=*leaf_offsets.add(i) as usize;
                    let (vx,vy,vz)=(*pos.add(v),*pos.add(v+1),*pos.add(v+2));
                    if vx<x{x=vx} if vx>xx{xx=vx}
                    if vy<y{y=vy} if vy>yy{yy=vy}
                    if vz<z{z=vz} if vz>zz{zz=vz}
                }
                *bounds.add(off)=x;*bounds.add(off+1)=y;*bounds.add(off+2)=z;
                *bounds.add(off+3)=xx;*bounds.add(off+4)=yy;*bounds.add(off+5)=zz;
            }else{
                let (a,b)=(6*a as usize,6**right.add(node) as usize);
                for k in 0..3{
                    let (u,v)=(*bounds.add(a+k),*bounds.add(b+k));
                    *bounds.add(off+k)=if u<v{u}else{v};
                    let (u,v)=(*bounds.add(a+3+k),*bounds.add(b+3+k));
                    *bounds.add(off+3+k)=if u>v{u}else{v};
                }
            }
        }
    }
}

// BVH closest-point query of cloth contact (src/clothing/cloth-contact.js
// closest()): same traversal order, same f64 barycentric arithmetic and
// same shared-edge tie-breaking as the JS loop, so face/u/v/normal/delta
// are identical. Positions/bounds/topology already live in WASM memory
// from bvh_refit, so a query copies nothing but the 8-f64 result.
// Returns the face offset (3*triangle) or -1; out = u,v,nx,ny,nz,dx,dy,dz.
#[no_mangle]
pub extern "C" fn alloc_f64(n:usize)->*mut f64{
    let mut v=Vec::<f64>::with_capacity(n);
    let p=v.as_mut_ptr(); std::mem::forget(v); p
}
#[no_mangle]
pub extern "C" fn bvh_closest(pos:*const f32,bounds:*const f32,left:*const i32,right:*const i32,order:*const u32,indices:*const u32,x:f64,y:f64,z:f64,limit:f64,out:*mut f64)->i32{
    unsafe{
        let dist=|node:usize|->f64{
            let i=node*6;
            let u=(0.0f64).max(*bounds.add(i) as f64-x).max(x-*bounds.add(i+3) as f64);
            let v=(0.0f64).max(*bounds.add(i+1) as f64-y).max(y-*bounds.add(i+4) as f64);
            let w=(0.0f64).max(*bounds.add(i+2) as f64-z).max(z-*bounds.add(i+5) as f64);
            u*u+v*v+w*w
        };
        let mut best=limit*limit;
        let mut face=-1i32;
        let mut stack=[0usize;128];
        let mut distances=[0.0f64;128];
        let mut top=1usize;
        stack[0]=0; distances[0]=dist(0);
        'search:while top>0{
            top-=1;
            let mut node=stack[top];
            if distances[top]>=best{continue}
            let mut a=*left.add(node);
            let mut b=*right.add(node);
            while a>0{
                let (da,db)=(dist(a as usize),dist(b as usize));
                if da<db{
                    if da>=best{continue 'search}
                    if db<best{stack[top]=b as usize;distances[top]=db;top+=1}
                    node=a as usize;
                }else{
                    if db>=best{continue 'search}
                    if da<best{stack[top]=a as usize;distances[top]=da;top+=1}
                    node=b as usize;
                }
                a=*left.add(node); b=*right.add(node);
            }
            let mut i=-a;
            while i<b{
                let f=*order.add(i as usize) as usize;
                i+=1;
                let (j,k,l)=(3**indices.add(f) as usize,3**indices.add(f+1) as usize,3**indices.add(f+2) as usize);
                let (ax,ay,az)=(*pos.add(j) as f64,*pos.add(j+1) as f64,*pos.add(j+2) as f64);
                let (bx,by,bz)=(*pos.add(k) as f64-ax,*pos.add(k+1) as f64-ay,*pos.add(k+2) as f64-az);
                let (cx,cy,cz)=(*pos.add(l) as f64-ax,*pos.add(l+1) as f64-ay,*pos.add(l+2) as f64-az);
                let (rx,ry,rz)=(x-ax,y-ay,z-az);
                let d1=bx*rx+by*ry+bz*rz;
                let d2=cx*rx+cy*ry+cz*rz;
                // Same region chain and arithmetic as the JS loop, but
                // bb/bc/cc and the three determinants are only
                // computed when a region test actually needs them:
                // corner-A faces skip them entirely, edge faces skip
                // the determinants of the later regions.
                let (u,v)=if d1<=0.0&&d2<=0.0{(0.0,0.0)}else{
                    let bb=bx*bx+by*by+bz*bz;
                    let bc=bx*cx+by*cy+bz*cz;
                    let cc=cx*cx+cy*cy+cz*cz;
                    let (d3,d4,d5,d6)=(d1-bb,d2-bc,d1-bc,d2-cc);
                    if d3>=0.0&&d4<=d3{(1.0,0.0)}
                    else if d6>=0.0&&d5<=d6{(0.0,1.0)}
                    else{
                        let cc2=d1*d4-d3*d2;
                        if cc2<=0.0&&d1>=0.0&&d3<=0.0{(d1/if bb==0.0{1.0}else{bb},0.0)}
                        else{
                            let bb2=d5*d2-d1*d6;
                            if bb2<=0.0&&d2>=0.0&&d6<=0.0{(0.0,d2/if cc==0.0{1.0}else{cc})}
                            else{
                                let aa=d3*d6-d5*d4;
                                if aa<=0.0&&d4>=d3&&d5>=d6{
                                    let den=(d4-d3)+(d5-d6);
                                    let v=(d4-d3)/if den==0.0{1.0}else{den};
                                    (1.0-v,v)
                                }else{
                                    let s=aa+bb2+cc2;
                                    let inv=1.0/if s==0.0{1.0}else{s};
                                    (bb2*inv,cc2*inv)
                                }
                            }
                        }
                    }
                };
                let (dx,dy,dz)=(rx-bx*u-cx*v,ry-by*u-cy*v,rz-bz*u-cz*v);
                let dd=dx*dx+dy*dy+dz*dz;
                if dd>=best{continue}
                let (nx,ny,nz)=(by*cz-bz*cy,bz*cx-bx*cz,bx*cy-by*cx);
                let len=(nx*nx+ny*ny+nz*nz).sqrt();
                if len<1e-14{continue}
                best=dd; face=f as i32;
                *out.add(0)=u; *out.add(1)=v;
                *out.add(2)=nx/len; *out.add(3)=ny/len; *out.add(4)=nz/len;
                *out.add(5)=dx; *out.add(6)=dy; *out.add(7)=dz;
            }
        }
        face
    }
}

// Area-weighted vertex normals (src/math/mesh.js normals()): the generic
// JS pass over every triangle ran on each epic evaluate (plus shape,
// torso, sculpt and garment refits calling the same helper). Same
// accumulation order and zero-length guard as the JS version; triangle
// indices are static per mesh and stay resident in WASM memory.
#[no_mangle]
pub extern "C" fn vertex_normals(pos:*const f32,tri:*const u32,tri_count:usize,out:*mut f32,vert_count:usize){
    unsafe{
        for i in 0..vert_count*3{*out.add(i)=0.0}
        for t in 0..tri_count{
            let a=(*tri.add(t*3) as usize)*3;
            let b=(*tri.add(t*3+1) as usize)*3;
            let c=(*tri.add(t*3+2) as usize)*3;
            let (x,y,z)=(*pos.add(b)-*pos.add(a),*pos.add(b+1)-*pos.add(a+1),*pos.add(b+2)-*pos.add(a+2));
            let (xx,yy,zz)=(*pos.add(c)-*pos.add(a),*pos.add(c+1)-*pos.add(a+1),*pos.add(c+2)-*pos.add(a+2));
            let (dx,dy,dz)=(y*zz-z*yy,z*xx-x*zz,x*yy-y*xx);
            for k in [a,b,c]{
                *out.add(k)+=dx;*out.add(k+1)+=dy;*out.add(k+2)+=dz;
            }
        }
        for i in (0..vert_count*3).step_by(3){
            let (nx,ny,nz)=(*out.add(i),*out.add(i+1),*out.add(i+2));
            let len=(nx*nx+ny*ny+nz*nz).sqrt();
            let k=1.0/if len==0.0{1.0}else{len};
            *out.add(i)=nx*k;*out.add(i+1)=ny*k;*out.add(i+2)=nz*k;
        }
    }
}

// Indexed gather-expand of xyz triples (src/math/mesh.js expand() and the
// restPositions expand in src/body/index.js): out[i] = src[map[i]] with
// optional uniform scale and Y offset. The JS gather over the ~90k render
// vertices ran on every shape change (restPositions) and again per
// attribute when the UV-seam split mesh syncs in the studio figure. The
// index map is static per mesh and stays resident in WASM memory; only
// the source triples go in and the expanded triples come back.
#[no_mangle]
pub extern "C" fn expand_gather(src:*const f32,map:*const u32,out:*mut f32,n:usize,scale:f32,dy:f32){
    unsafe{
        for i in 0..n{
            let k=(*map.add(i) as usize)*3;
            let o=i*3;
            *out.add(o)=*src.add(k)*scale;
            *out.add(o+1)=*src.add(k+1)*scale+dy;
            *out.add(o+2)=*src.add(k+2)*scale;
        }
    }
}

// BVH sweep query of cloth contact (src/clothing/cloth-contact.js
// sweep()): same segment-AABB plus slab pruning, same f64 face math
// and same early travel<=0 exit as the JS loop, so travel and slide
// are identical. Positions/bounds/topology already live in WASM
// memory from bvh_refit, so a query copies nothing but the slide.
// Returns travel; out[0] = slide. has_support=0 ignores sn*.
#[no_mangle]
pub extern "C" fn bvh_sweep(pos:*const f32,bounds:*const f32,left:*const i32,right:*const i32,order:*const u32,indices:*const u32,x:f64,y:f64,z:f64,dx:f64,dy:f64,dz:f64,margin:f64,snx:f64,sny:f64,snz:f64,has_support:u32,out:*mut f64)->f64{
    unsafe{
        let (x0,x1)=(x+0.0f64.min(dx),x+0.0f64.max(dx));
        let (y0,y1)=(y+0.0f64.min(dy),y+0.0f64.max(dy));
        let (z0,z1)=(z+0.0f64.min(dz),z+0.0f64.max(dz));
        let mut slide=0.0f64;
        let mut travel=1.0f64;
        let mut stack=[0usize;128];
        let mut top=1usize;
        stack[0]=0;
        let idx=if dx!=0.0{1.0/dx}else{0.0};
        let idy=if dy!=0.0{1.0/dy}else{0.0};
        let idz=if dz!=0.0{1.0/dz}else{0.0};
        let slab=(dx!=0.0) as u32+(dy!=0.0) as u32+(dz!=0.0) as u32>1;
        while top>0{
            top-=1;
            let node=stack[top];
            let off=6*node;
            let (bx0,by0,bz0)=(*bounds.add(off) as f64,*bounds.add(off+1) as f64,*bounds.add(off+2) as f64);
            let (bx1,by1,bz1)=(*bounds.add(off+3) as f64,*bounds.add(off+4) as f64,*bounds.add(off+5) as f64);
            if x1<bx0||y1<by0||z1<bz0||x0>bx1||y0>by1||z0>bz1{continue}
            if slab{
                let (mut tmin,mut tmax)=(0.0f64,1.0f64);
                if dx!=0.0{let (mut ta,mut tb)=((bx0-x)*idx,(bx1-x)*idx);
                    if ta>tb{let t=ta;ta=tb;tb=t}
                    if ta>tmin{tmin=ta} if tb<tmax{tmax=tb}}
                else if x<bx0||x>bx1{continue}
                if dy!=0.0{let (mut ta,mut tb)=((by0-y)*idy,(by1-y)*idy);
                    if ta>tb{let t=ta;ta=tb;tb=t}
                    if ta>tmin{tmin=ta} if tb<tmax{tmax=tb}}
                else if y<by0||y>by1{continue}
                if dz!=0.0{let (mut ta,mut tb)=((bz0-z)*idz,(bz1-z)*idz);
                    if ta>tb{let t=ta;ta=tb;tb=t}
                    if ta>tmin{tmin=ta} if tb<tmax{tmax=tb}}
                else if z<bz0||z>bz1{continue}
                if tmin>tmax+1e-9{continue}
            }
            let a=*left.add(node);
            let b=*right.add(node);
            if a>0{stack[top]=a as usize;top+=1;stack[top]=b as usize;top+=1;continue}
            let mut i=-a;
            while i<b{
                let f=*order.add(i as usize) as usize;
                i+=1;
                let (j,k,l)=(3**indices.add(f) as usize,3**indices.add(f+1) as usize,3**indices.add(f+2) as usize);
                let (bx,by,bz)=(*pos.add(k) as f64-*pos.add(j) as f64,*pos.add(k+1) as f64-*pos.add(j+1) as f64,*pos.add(k+2) as f64-*pos.add(j+2) as f64);
                let (cx,cy,cz)=(*pos.add(l) as f64-*pos.add(j) as f64,*pos.add(l+1) as f64-*pos.add(j+1) as f64,*pos.add(l+2) as f64-*pos.add(j+2) as f64);
                let (nx,ny,nz)=(by*cz-bz*cy,bz*cx-bx*cz,bx*cy-by*cx);
                let inward=-(nx*dx+ny*dy+nz*dz);
                if inward<=1e-15{continue}
                let (rx,ry,rz)=(x-*pos.add(j) as f64,y-*pos.add(j+1) as f64,z-*pos.add(j+2) as f64);
                let plane=rx*nx+ry*ny+rz*nz;
                if plane<0.0||plane>inward{continue}
                let u=rx*(dy*cz-dz*cy)+ry*(dz*cx-dx*cz)+rz*(dx*cy-dy*cx);
                if u<0.0||u>inward{continue}
                let v=dx*(ry*bz-rz*by)+dy*(rz*bx-rx*bz)+dz*(rx*by-ry*bx);
                if v<0.0||u+v>inward{continue}
                let length=(nx*nx+ny*ny+nz*nz).sqrt();
                if has_support!=0{
                    let along=nx*snx+ny*sny+nz*snz;
                    if along>0.75*length{
                        let s=(inward-plane+margin*length)/along;
                        if s>slide{slide=s}
                        continue;
                    }
                }
                let t=(plane-margin*length)/inward;
                if t<travel{travel=t}
                if travel<=0.0{*out=slide;return 0.0}
            }
        }
        *out=slide;
        travel
    }
}

// Changed-vertex scan of cloth contact (src/clothing/cloth-contact.js
// refit()): compare the posed positions against the previous frame,
// box the previous coordinates of every moved vertex and resync prev
// to pos. Was a JS loop over all ~75k skin vertices on every refit
// without a pose version (~0.3-0.45ms synthetic), even when nothing
// or only a stitch patch moved; positions are copied in once and the
// same copy then serves bvh_refit (wide) or closest/sweep (small).
// Returns 0 = unchanged, 1 = small (box in out[0..6] as f64
// x,y,z,X,Y,Z), 2 = wide (box reached the 0.5 region limit, or a
// previous coordinate was NaN, which the JS scan also turned into a
// full refit through its NaN box). prev ends equal to pos in every
// case, exactly like the JS scan leaves `previous`.
#[no_mangle]
pub extern "C" fn bvh_changed_box(pos:*const f32,prev:*mut f32,verts:usize,out:*mut f64)->u32{
    unsafe{
        let (mut x,mut y,mut z)=(f64::INFINITY,f64::INFINITY,f64::INFINITY);
        let (mut xx,mut yy,mut zz)=(f64::NEG_INFINITY,f64::NEG_INFINITY,f64::NEG_INFINITY);
        let mut changed=false;
        for v in 0..verts{
            let i=3*v;
            // Bitwise compare first: -0 vs 0 counts as moved (the box
            // then just includes that vertex), a staying NaN counts as
            // unchanged (its leaf bounds already ignore it). Both keep
            // the resulting bounds identical to the JS scan.
            if (pos.add(i) as *const u64).read_unaligned()==(prev.add(i) as *const u64).read_unaligned()
                &&*(pos.add(i+2) as *const u32)==*(prev.add(i+2) as *const u32){continue}
            let (a,b,c)=(*prev.add(i),*prev.add(i+1),*prev.add(i+2));
            let (pa,pb,pc)=(*pos.add(i),*pos.add(i+1),*pos.add(i+2));
            changed=true;
            if a.is_nan()||b.is_nan()||c.is_nan(){
                std::ptr::copy_nonoverlapping(pos,prev,3*verts);
                return 2;
            }
            let (a,b,c)=(a as f64,b as f64,c as f64);
            if a<x{x=a} if a>xx{xx=a}
            if b<y{y=b} if b>yy{yy=b}
            if c<z{z=c} if c>zz{zz=c}
            if xx-x>=0.5||yy-y>=0.5||zz-z>=0.5{
                std::ptr::copy_nonoverlapping(pos,prev,3*verts);
                return 2;
            }
            *prev.add(i)=pa;*prev.add(i+1)=pb;*prev.add(i+2)=pc;
        }
        if !changed{return 0}
        *out=x;*out.add(1)=y;*out.add(2)=z;
        *out.add(3)=xx;*out.add(4)=yy;*out.add(5)=zz;
        1
    }
}
