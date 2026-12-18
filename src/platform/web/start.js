import {attr,button,div,h,icon,span} from '../../app/ui.js'
import {editorFrame,sections} from '../../app/frame.js'
import {bodyGroups} from '../../epic/ranges.js'
import {handles,workspaceLock} from './handles.js'
import {setPackVersion} from '../host.js'
import {digest} from './projects.js'
import {missingCharacter} from '../../../services/character-catalog.mjs'
import {mountPackages} from '../packages.js'
import {nativeFiles,servePack,packClientId} from './pack-bridge.js'
import {installPerfReport} from '../../app/perf-report.js'
import '../../app/editor.css'
import '../../app/companion-access.css'
import './start.css'

async function control(){
  const sw=navigator.serviceWorker
  const worker=new URL('/pack-worker.js',location.origin)
  await sw.register(worker,{type:'module',updateViaCache:'none'})
  const ready=async()=>{
    await sw.ready
    if(!sw.controller)await new Promise(resolve=>sw.addEventListener('controllerchange',resolve,{once:true}))
    if(sw.controller.scriptURL!==worker.href)throw Error('Unexpected service worker. Use a dedicated editor origin.')
  }
  await Promise.race([ready(),new Promise((_,reject)=>setTimeout(()=>reject(Error('The browser could not start the local file service. Reload to retry.')),12000))])
}

function showFrame(entry){
  const loading=document.getElementById('loading')
  if(entry==='editor'){
    const {root,header,nav,editor,presetPane,stage,layout}=editorFrame()
    root.classList.add('opening')
    const brand=div('brand',attr(h('img'),{src:'./humanoit.png',alt:'',width:24,height:24}),
      h('strong','pg-brand-name','Humanoit',span('',' Editor')))
    const open=button('Open',()=>location.assign('./'),'FolderOpen','pg-app-btn','Open project')
    header.append(div('pg-app-tabs',brand,div('pg-app-actions',open)))
    sections(nav,'epic')
    presetPane.hidden=true
    editor.append(div('rail-title pg-panel-chrome',h('h2','',icon('UserRound'),'Body')),
      ...Object.keys(bodyGroups).map(label=>div('pg-module-head opening-group',icon('ChevronRight'),span('section-title',label))))
    stage.append(div('stage-top pg-scene-head',icon('Box'),span('','Viewport')),div('viewport'))
    root.replaceChildren(header,layout,loading)
  }
  const progress=loading.querySelector('progress'),message=loading.querySelector('[role=status]')
  const retry=button('Try again',null,'RefreshCw','primary')
  retry.hidden=true
  loading.append(retry)
  return {
    status(text){message.textContent=text},
    wait(text,label){
      retry.lastElementChild.textContent=label
      message.textContent=text
      progress.hidden=true
      retry.hidden=false
      retry.focus()
      return new Promise(resolve=>{
        retry.onclick=()=>{
          retry.hidden=true
          progress.hidden=false
          resolve()
        }
      })
    },
    ready(){retry.remove()}
  }
}

async function characterFiles(){
  let present=await nativeFiles()
  if(!present)return
  if(missingCharacter(present).length){
    const {characterSetup}=await import('../../app/character-setup.js')
    if(!(await characterSetup({startup:true}))?.coreReady)return
    present=await nativeFiles()
    if(!present||missingCharacter(present).length)throw Error('Check the local character installation and reconnect.')
  }
  return present
}

async function mount(present){
  const client=await packClientId()
  await handles(store=>store.put({native:true,name:'Companion',client,present},'pack'),'readwrite')
  const release=servePack()
  try{
    const [check,idle]=await Promise.all([
      fetch('/api/humanoit/epic-tables',{cache:'no-store'}),
      fetch('/motion/Idle.fmo')])
    if(!check.ok||!check.headers.get('content-type')?.includes('application/json'))
      throw Error('Cannot read the character tables. Check Companion and try again.')
    const clip=idle.ok?await digest(await idle.arrayBuffer()):'unavailable'
    setPackVersion(await digest(await check.arrayBuffer())+':'+clip)
    mountPackages(present,true)
    return release
  }catch(error){release();throw error}
}

// Only a character workspace needs exclusive access. The project launcher
// can list local files without starting the service or acquiring this lock.
function activate(view,swReady){
  return new Promise((resolve,reject)=>{
    navigator.locks.request(workspaceLock,{ifAvailable:true},async lock=>{
      if(!lock)throw Error('Another Humanoit tab is using the editor. Close it and try again.')
      const present=await characterFiles()
      if(!present)return resolve(false)
      view.status('Loading character files…')
      await swReady
      const release=await mount(present)
      window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()},{once:true})
      const hidden=new Promise(done=>window.addEventListener('pagehide',done,{once:true}))
      resolve(true)
      try{await hidden}finally{release()}
    }).catch(reject)
  })
}

export async function openWebWorkspace(entry){
  installPerfReport()
  const view=showFrame(entry)
  for(;;){
    try{
      if(!isSecureContext||!navigator.serviceWorker||!navigator.locks)
        throw Error('Use a secure address or localhost in a browser with service worker support.')
      view.status('Checking character files…')
      // Service worker registration and the Companion inventory check are
      // independent; run them concurrently instead of back to back.
      const swReady=control()
      swReady.catch(()=>{})
      if(await activate(view,swReady)){
        view.ready()
        return
      }
      await view.wait('The editor needs character files to open.','Review editor files')
    }catch(error){
      await view.wait(error.message||'Could not open the editor.','Try again')
    }
  }
}
