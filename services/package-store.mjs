import {createHash} from 'node:crypto'
import {constants} from 'node:fs'
import {open,realpath,stat} from 'node:fs/promises'
import {join} from 'node:path'
import {generatedKeys,managedFolder} from './character-catalog.mjs'
import {contentFiles} from './content-catalog.mjs'
import {epicRoot,modelRoot} from './epic-paths.mjs'
import files from './pack-files.json' with {type:'json'}
import {expectedHash,matchesHash,entries,managed,conversions} from './package-catalog.mjs'

export {modelRoot}
export function validate(bytes,record){
  if(!matchesHash(record,bytes.length,createHash('sha256').update(bytes).digest('hex')))
    throw Error('Package checksum mismatch.')
  return bytes
}

const rootCache=new Map()
async function pathFor(root,key){
  let base=rootCache.get(root)
  if(!base){base=await realpath(root);rootCache.set(root,base)}
  const path=join(base,key)
  if(await realpath(path)!==path)throw Error('Unexpected package link.')
  return path
}

// Files verified once in this process need not be re-hashed on every read
// as long as size and mtime are unchanged. First read always verifies.
const verifiedCache=new Map()

export async function readVerified(root,key,record){
  const path=await pathFor(root,key)
  const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const info=await file.stat()
    if(!info.isFile())throw Error('Unexpected file size.')
    const bytes=await file.readFile()
    if(process.platform==='linux'&&(generatedKeys.has(key)||[...generatedKeys.keys()].some(k=>key.endsWith('/'+k))))return bytes // linux-generated encodings differ
    if(!expectedHash(record,info.size))throw Error('Unexpected file size.')
    const stamp=info.size+':'+info.mtimeMs
    if(verifiedCache.get(path)===stamp)return bytes
    validate(bytes,record)
    verifiedCache.set(path,stamp)
    return bytes
  }finally{await file.close()}
}
export function readPackFile(key,root=epicRoot){
  if(!Object.hasOwn(files,key))throw Error('Unknown package file.')
  return readVerified(root,key,files[key])
}
export function readModel(id,root=modelRoot){
  if(!Object.hasOwn(managed,id))throw Error('Unknown package.')
  const item=managed[id]
  return readVerified(root,item.path,item.key?files[item.key]:item)
}

// Presence check without reading file contents. Startup only needs to
// know which generated files exist; full checksum verification still
// happens in readVerified on actual use.
export async function checkMountedFile(key,pack,root=modelRoot){
  const group=generatedKeys.get(key)
  const candidates=group?[join(managedFolder,group,key),key]
    :[key,key,join('Library',files[key]?.sha256||'')]
  const roots=group?[root,pack]:[pack,root,root]
  for(const [i,candidate] of candidates.entries()){
    try{
      const info=await stat(await pathFor(roots[i],candidate))
      if(info.isFile()&&(group||expectedHash(files[key],info.size)))return true
    }catch{}
  }
  return false
}

export async function checkMountedModel(id,pack,root=modelRoot,source){
  if(!Object.hasOwn(managed,id))return false
  const {key,path}=managed[id]
  if(key&&await checkMountedFile(key,pack,root))return true
  try{
    const info=await stat(await pathFor(root,path))
    return info.isFile()
  }catch{return false}
}

const supplements=new Map(Object.entries(conversions).map(([id,item])=>[item.key,id]))
const extras=entries.filter(([key])=>!generatedKeys.has(key))
const libraryPath=key=>join('Library',files[key].sha256)
export async function readMountedFile(key,pack,root=modelRoot,source){
  if(contentFiles.has(key)){
    try{return await readVerified(root,libraryPath(key),files[key])}
    catch{/* An authorized local pack can also provide the same pinned file. */}
  }
  const group=generatedKeys.get(key)
  if(group){
    // Generated files live in the managed store; checking the imported
    // pack first wasted a failed lookup per file on every startup.
    try{return await readVerified(root,join(managedFolder,group,key),files[key])}
    catch{return readPackFile(key,pack)}
  }
  try{return await readPackFile(key,pack)}
  catch(error){
    const id=supplements.get(key)
    if(id){
      try{return await readModel(id,root)}
      catch(e){if(!source)throw e}
    }
    // Read each optional input in place only if no installed copy is valid.
    if(source)return readPackFile(key,source)
    throw error
  }
}
export function readMountedModel(id,pack,root,source){
  if(!Object.hasOwn(managed,id))throw Error('Unknown package.')
  const {key}=managed[id]
  return key?readMountedFile(key,pack,root,source):readModel(id,root)
}

// Presence is cheap. Verify again against the pinned hash on every read.
async function discover(root,selection,location=key=>key){
  const present=await Promise.all(selection.map(async([key,record])=>{
    try{
      const info=await stat(await pathFor(root,location(key)))
      if(info.isFile()&&expectedHash(record,info.size))return key
    }catch{}
  }))
  return present.filter(Boolean)
}
export const availableFiles=(root=epicRoot)=>discover(root,entries)

// Discovery only. readMountedFile checks the full digest before every use.
export async function availableMountedFiles(pack=epicRoot,root=modelRoot,source){
  const present=new Set(await availableFiles(pack))
  if(source)for(const key of await discover(source,extras))present.add(key)
  const library=[...contentFiles.keys()].map(key=>[key,files[key]])
  for(const key of await discover(root,library,libraryPath))present.add(key)
  await Promise.all([...generatedKeys].map(async([key,id])=>{
    if(present.has(key))return
    try{
      const info=await stat(await pathFor(root,join(managedFolder,id,key)))
      if(info.isFile())present.add(key) // local linux generated
    }catch{}
  }))
  return [...present]
}
