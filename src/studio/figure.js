import {createToeRefinement} from '../extremities/toe-refinement.js'
import {createFootDetail} from '../extremities/foot-detail.js'
import {createHandDetail,raisedFingernails} from '../extremities/hand-detail.js'
import {syncToePlates,disposeToePlates,recolorToePlates} from '../extremities/toe-plates.js'
import {syncFingerNails,disposeFingerNails,recolorFingerNails} from '../extremities/finger-nails.js'
import {expand,normals} from '../math/mesh.js'
import {contactSurface} from './contact-surface.js'
import {knitNormals} from './base-layer.js'
import {eyePreview} from '../portrait/eye-preview.js'
import {hairStudio} from '../hair-studio/index.js'
import {createStrandShadows} from '../hair-studio/strand-shadow.js'
import * as T from 'three'
import {createPortrait} from '../portrait/index.js'
import {createWardrobe} from '../wardrobe/index.js'
import {createSkirt} from '../skirt/index.js'
import {createSurface,studioLook} from './fabric.js'
import {inheritSource} from './material-slots.js'
import {eyeKeys} from '../portrait/eye-settings.js'
import {lashDefaults} from '../portrait/head-properties.js'

// The source switch gates the whole material pass, independently of
// slot assignment. Keep clothes, pose, camera and authored values unchanged.
const defaultInputs=Object.fromEntries([...Object.keys(studioLook).filter(k=>/^(skin|nail|lip)/.test(k)),...eyeKeys].map(k=>[k,studioLook[k]]))
export function materialView(look){
  if(inheritSource(look))return look
  return {...look,...defaultInputs,skinSource:'studio',eyeSource:'studio',faceMap:null,lipMap:null,
    textureOverrides:false,creatorSkin:null,creatorMakeup:null,creatorDental:undefined,
    creatorLashes:{...lashDefaults,bEnableGrooms:look.creatorLashes?.bEnableGrooms??lashDefaults.bEnableGrooms}}
}
// The temporary standing routine has no decoded garment group, but it
// shares the final player's presentation path. Ordinary pose edits and
// unrecorded clip playback retain the interactive update path.
export function isDynamicFrame(frame){
  return !!(frame?.preview||frame?.routinePreview)
}

export function updateBodyBounds(geometry,frame,editing=false){
  // This runs on every figure update over ~90k packed XYZ triples.
  // Three's computeBoundingBox/computeBoundingSphere walk the attribute
  // through getX/getY/getZ per vertex, and computeBoundingSphere scans
  // the box a second time internally: three slow passes where the two
  // tight loops below produce bit-identical box and sphere values
  // (same centre and radius formulas; Math.min/max keep NaN positions
  // propagating into the box exactly as Three's scan does). Morph,
  // GL, interleaved or normalized attributes keep the Three path,
  // which is the only one that interprets them correctly.
  const attr=geometry.attributes?.position
  if(!attr||attr.itemSize!==3||attr.normalized||attr.isGLBufferAttribute||
     attr.isInterleavedBufferAttribute||!attr.array||attr.array.length<3||
     geometry.morphAttributes?.position){
    geometry.computeBoundingBox()
    if(editing||frame?.preview||frame?.blendPreview){
      geometry.boundingBox.getBoundingSphere(geometry.boundingSphere??=new T.Sphere())
    }else geometry.computeBoundingSphere()
    return
  }
  const p=attr.array
  let minX=Infinity,minY=Infinity,minZ=Infinity
  let maxX=-Infinity,maxY=-Infinity,maxZ=-Infinity
  for(let i=0;i<p.length;i+=3){
    const x=p[i],y=p[i+1],z=p[i+2]
    minX=Math.min(minX,x);maxX=Math.max(maxX,x)
    minY=Math.min(minY,y);maxY=Math.max(maxY,y)
    minZ=Math.min(minZ,z);maxZ=Math.max(maxZ,z)
  }
  const box=geometry.boundingBox??=new T.Box3()
  box.min.set(minX,minY,minZ)
  box.max.set(maxX,maxY,maxZ)
  const sphere=geometry.boundingSphere??=new T.Sphere()
  const cx=(minX+maxX)*.5,cy=(minY+maxY)*.5,cz=(minZ+maxZ)*.5
  sphere.center.set(cx,cy,cz)
  if(editing||frame?.preview||frame?.blendPreview){
    // The box sphere, as getBoundingSphere computes it.
    const dx=maxX-minX,dy=maxY-minY,dz=maxZ-minZ
    sphere.radius=Math.sqrt(dx*dx+dy*dy+dz*dz)*.5
  }else{
    // The tight picking sphere, as computeBoundingSphere computes it.
    let radius2=0
    for(let i=0;i<p.length;i+=3){
      const dx=cx-p[i],dy=cy-p[i+1],dz=cz-p[i+2]
      radius2=Math.max(radius2,dx*dx+dy*dy+dz*dz)
    }
    sphere.radius=Math.sqrt(radius2)
  }
}

export async function createFigure(body) {
  let seatNormals
  const geometry=new T.BufferGeometry()
  geometry.setIndex(new T.BufferAttribute(body.triangles||body.indices,1))
  const surface=await createSurface(body,{studio:true}),smoothKnit=knitNormals(body)
  // The UV baker compiles fabricGLSL separately and retains the export layer.
  surface.material.defines.STUDIO_PREVIEW=1
  // A viewport-only sculpt material. The fitted material stays ready for UV baking.
  const clay=new T.MeshStandardMaterial({name:'Plain clay',color:new T.Color(.48,.477,.485),roughness:.72})
  for(const [key,attr] of Object.entries(surface.attributes))geometry.setAttribute(key,attr)
  const mesh=new T.Mesh(geometry,surface.material)
  mesh.castShadow=mesh.receiveShadow=true
  mesh.name='Fitted body'
  const group=new T.Group()
  group.add(mesh)
  const portrait=body.engine==='epic'?createPortrait(body,surface.uniforms.eyeClosure.value):null
  const studio=portrait?hairStudio(body,portrait.group):null
  const strandShadows=studio&&createStrandShadows(group,studio,surface)
  const skirt=body.engine==='epic'?createSkirt(body):null
  const wardrobe=body.engine==='epic'?createWardrobe(body):null
  if(wardrobe)group.add(wardrobe.group)
  if(portrait)group.add(portrait.group)
  if(skirt)group.add(skirt.group)
  // Keep simulation, picking and sculpting on welded points. Only expand the
  // render mesh at UV seams for materials that sample the texture tiles.
  const contact=contactSurface(),tips=createToeRefinement(body)
  let first=true,preview,current,split,patch,slotUVs=false
  function syncMapped(){
    const bodyUVs=surface.uniforms.bodyDetailMap.value&&mesh.material===surface.material&&surface.uniforms.clayMode.value===0
    if(!(bodyUVs||surface.overrides.enabled||surface.makeup.enabled||slotUVs)||body.engine!=='epic'){mesh.geometry=contact.update(geometry,patch);return}
    const indices=body.baseIndex
    if(!split){
      split=new T.BufferGeometry()
      split.setIndex(new T.BufferAttribute(body.indices,1))
      split.setAttribute('uv',new T.BufferAttribute(Float32Array.from(body.uv,(v,i)=>i%2?v:v*.5),2))
      split.userData.toWelded=indices
    }
    for(const [key,attr] of Object.entries(geometry.attributes)){
      let dst=split.attributes[key]
      const stride=attr.itemSize
      if(!dst){
        dst=new T.BufferAttribute(new attr.array.constructor(indices.length*stride),stride,attr.normalized)
        split.setAttribute(key,dst)
      }else if(dst.sourceVersion===attr.version&&dst.source===attr.array)continue
      if(stride===3)expand(attr.array,indices,dst.array)
      else for(let j=0,k=0;j<indices.length;j++){
        const s=indices[j]*stride
        for(let c=0;c<stride;c++)dst.array[k++]=attr.array[s+c]
      }
      dst.sourceVersion=attr.version;dst.source=attr.array;dst.needsUpdate=true
    }
    split.boundingSphere=geometry.boundingSphere
    split.boundingBox=geometry.boundingBox
    mesh.geometry=contact.update(split,patch)
  }
  function animateEyes(sample,settings){
    if(!sample){
      if(!preview)return false
      preview.restore();preview=null
    }else{
      if(!portrait?.group.visible||!current?.head)return false
      preview??=eyePreview(body,geometry,portrait,current,settings)
      preview.update(sample)
    }
    syncMapped()
    return true
  }
  function fittedNormals(source,tailored){
    const normals=smoothKnit(source)
    if(!tailored||body.engine!=='epic')return normals
    seatNormals??=knitNormals(body,true)
    return seatNormals(normals)
  }
  function exportNormals(){
    const normal=geometry.attributes.normal
    if(!surface.uniforms.baseLayer.value)return normal
    return new T.BufferAttribute(fittedNormals(normal.array,surface.uniforms.tailored.value),3)
  }
  function setSurface(m){
    for(const [key,src] of [['position',m.positions],['normal',m.normals]]){
      if(!geometry.attributes[key])geometry.setAttribute(key,new T.BufferAttribute(src,3).setUsage(T.DynamicDrawUsage))
      else {geometry.attributes[key].array=src;geometry.attributes[key].needsUpdate=true}
    }
  }
  function previewSurface(m){
    surface.shadows.update(group)
    setSurface(m)
    // Partial sculpt previews have no newly posed nails or toe normals.
    if(!patch?.seated)patch=current.refinement
    syncMapped()
  }
  function syncDigits(m,look){
    syncFingerNails({body,mesh,m,look,geometry})
    const plates=syncToePlates({body,mesh,m,look,geometry})
    patch=tips.update(m,look,plates)
    if(patch?.seated)setSurface(patch.seated)
    syncMapped()
  }
  let detail,detailKey,detailRest,detailPositions,detailNormals
  let hands,handKey,handRest
  function update(m,look=studioLook,contactOnly=false){
    surface.uniforms.shinDefinition.value=m.shinDefinition??0
    const settings=body.engine==='epic'&&look.footDetail
    const key=settings&&Object.keys(settings).length?JSON.stringify(settings):''
    if(key!==detailKey||key&&detailRest!==m.restPositions&&!detail.sameRest(m.restPositions)){
      detail?.dispose()
      detailKey=key
      detail=key?createFootDetail({body,mesh:{geometry},rest:m.restPositions,settings}):null
    }
    detailRest=m.restPositions
    const skin=body.engine==='epic'&&look.handDetail
    const handSettings=skin&&Object.keys(skin).length?JSON.stringify([
      skin,raisedFingernails(m.digits,'left'),raisedFingernails(m.digits,'right')
    ]):''
    if(handKey!==handSettings){
      hands?.dispose()
      handRest=m.restPositions
      handKey=handSettings
      hands=handSettings?createHandDetail({body,mesh:{geometry},rest:handRest,settings:skin,digits:m.digits}):null
    }else if(hands&&handRest!==m.restPositions){
      handRest=m.restPositions
      hands.rebind(handRest)
    }
    if(hands&&!hands.displaced)hands.update(m)
    if(detail||hands?.displaced){
      // Keep all sculpt, simulation and undo buffers in their authored state.
      detailPositions??=new Float32Array(m.positions.length)
      detailNormals??=new Float32Array(m.normals.length)
      detailPositions.set(m.positions)
      detail?.update({positions:detailPositions,digits:m.digits,time:performance.now()*.001,pressure:m.footPressure??m.dynamics?.pressure,covered:look.fittedStockings||look.closedFootwear})
      if(hands?.displaced)hands.update({positions:detailPositions,normal:m.normals})
      if(hands?.displaced){
        // The hand and foot patches are disjoint. Keep authored normals
        // on the rest of the body, including simulated contact surfaces.
        detail?.shade(detailPositions,m.normals,detailNormals)
        hands.shade(detailPositions,detail?detailNormals:m.normals,detailNormals)
      }else if(look.bodyEditing||isDynamicFrame(m))detail.shade(detailPositions,m.normals,detailNormals)
      else normals(detailPositions,body.triangles,detailNormals)
      m={...m,positions:detailPositions,normals:detailNormals}
    }
    current=m
    surface.shadows.update(group)
    setSurface(m)
    updateBodyBounds(geometry,m,look.bodyEditing)
    look=materialView(look)
    if(contactOnly&&!first&&!preview){
      syncDigits(m,look)
      return
    }
    preview=null
    const dressed=look.clothing!==false
    const sculpt=!dressed&&look.shade!=='studio'
    mesh.material=sculpt?clay:surface.material
    const mode=look.shade==='rig'?'clay':look.shade
    const frame=body.engine==='epic'?-m.values[28]*.5:m.values.frame*.01
    const covered=look.showHair===false||dressed&&look.head&&look.head!=='none'
    const dirty=portrait?.update(m,{...look,mode,frame,hair:covered?'none':look.hair,skin:new T.Color(look.skin),hairColor:new T.Color(look.hairColor)})
    if(portrait)portrait.group.visible=mode!=='wire'
    studio?.update(m,look,!covered&&mode!=='wire')
    // The material switch can disable the source maps. Slot selection still needs both UV tiles.
    slotUVs=look.creatorMaterials?.enabled===true
    surface.update(look,dirty||first?portrait?.tint:null)
    syncDigits(m,look)
    if(skirt){
      skirt.group.visible=dressed&&!!look.skirt&&(!look.bottom||look.bottom==='none')
      if(skirt.group.visible)skirt.update(m,{mode,color:new T.Color(look.shorts),trim:new T.Color(look.trim),length:look.skirtLength*.01})
    }
    wardrobe?.update(m,look)
    first=false
  }
  function updatePolish(look){
    const view=materialView(look)
    surface.updatePolish(view)
    recolorToePlates(mesh,view)
    recolorFingerNails(mesh,view)
  }
  function dispose(){
    strandShadows?.dispose()
    tips.dispose();patch=null
    detail?.dispose();hands?.dispose();disposeToePlates(mesh);disposeFingerNails(mesh)
    group.removeFromParent();contact.dispose();split?.dispose();geometry.dispose();surface.material.dispose();clay.dispose()
    studio?.dispose();portrait?.dispose();skirt?.dispose();wardrobe?.dispose()
  }
  return {body,group,mesh,geometry,portrait,studio,strandShadows,skirt,wardrobe,surface,update,previewSurface,updatePolish,exportNormals,animateEyes,dispose}
}
