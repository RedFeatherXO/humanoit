import {readFileSync} from 'node:fs'
const {instance}=await WebAssembly.instantiate(readFileSync(new URL('./target/wasm32-unknown-unknown/release/humanoit_kernels.wasm',import.meta.url)),{})
const {memory,alloc,morph_blend}=instance.exports
const n=300000,k=40
const base=new Float32Array(n).map((_,i)=>Math.sin(i))
const deltas=new Float32Array(n*k).map((_,i)=>Math.cos(i)*0.01)
const weights=new Float32Array(k).map((_,i)=>i/k)
const out=new Float32Array(n)
const js=()=>{out.set(base);for(let j=0;j<k;j++){const w=weights[j],o=j*n;for(let i=0;i<n;i++)out[i]+=w*deltas[o+i]}}
let t=Date.now();for(let r=0;r<20;r++)js();console.log('JS ms/run',(Date.now()-t)/20)
const bp=alloc(n),dp=alloc(n*k),wp=alloc(k),op=alloc(n)
new Float32Array(memory.buffer,bp,n).set(base)
new Float32Array(memory.buffer,dp,n*k).set(deltas)
new Float32Array(memory.buffer,wp,k).set(weights)
t=Date.now();for(let r=0;r<20;r++)morph_blend(bp,dp,wp,op,n,k);console.log('Rust WASM ms/run',(Date.now()-t)/20)
