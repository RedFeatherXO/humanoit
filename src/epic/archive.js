import {readRuntime} from './package-reader.js'
import {applySkin4,topology} from '../math/mesh.js'

async function decompress(buf) {
  if(globalThis.DecompressionStream){
    const stream=new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))
    return new Response(stream).arrayBuffer()
  }
  const {gunzipSync}=await import('fflate')
  return gunzipSync(buf).buffer
}
export async function readEpic({bytes,onProgress=()=>{}}={}) {
  const compressed=bytes||await readRuntime('epic/form-v1.bin',{onProgress:p=>onProgress(.72*p)})
  onProgress(.74)
  const buffer=await decompress(compressed),view=new DataView(buffer)
  if(view.getUint32(0)!==0x46524d41) throw new Error('Invalid body archive')
  onProgress(.87)
  const length=view.getUint32(4,true),start=8+((length+3)&~3)
  const data=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,8,length)))
  if(data.version!==1)throw new Error('Unsupported archive revision')
  const types={f4:Float32Array,u4:Uint32Array,i2:Int16Array,u2:Uint16Array,u1:Uint8Array}
  for(const [key,[type,offset,count]] of Object.entries(data.arrays)){
    data[key]=new types[type](buffer,start+offset,count)
  }
  const {quads,base,baseIndex,regionNames,vertexCount}=data
  const indices=new Uint32Array(6*quads.length/4)
  for(let i=0,j=0;i<quads.length;i+=4,j+=6){
    const flip=data.diagonal?.[i>>2]||0
    indices[j]=quads[i];indices[j+1]=quads[i+1];indices[j+2]=quads[i+2+flip]
    indices[j+3]=quads[i+flip];indices[j+4]=quads[i+2];indices[j+5]=quads[i+3]
  }
  data.indices=indices
  // Plain loops, not TypedArray.from with a callback: the callback form
  // goes through the iterator protocol per element and measured ~60x
  // slower than these loops at body size (synthetic, Node), which put
  // hundreds of ms on every archive load for identical values.
  const triangles=new Uint32Array(indices.length)
  for(let i=0;i<indices.length;i++)triangles[i]=baseIndex[indices[i]]
  data.triangles=triangles
  const anchor=new Float32Array(base.length)
  for(let i=0;i<base.length;i++)anchor[i]=base[i]*.01
  data.anchor=anchor
  data.regions={}
  for(let k=0;k<regionNames.length;k++){
    const mask=data.masks.subarray(k*vertexCount,(k+1)*vertexCount)
    const region=new Float32Array(vertexCount)
    for(let i=0;i<vertexCount;i++)region[i]=mask[i]/255
    data.regions[regionNames[k]]=region
  }
  data.topology=topology(vertexCount,data.triangles)
  Object.assign(data,applySkin4(data))
  onProgress(.95)
  return data
}
