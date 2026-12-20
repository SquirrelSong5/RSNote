// npm run compile && node tests/structure-range.ts
import { launchElectron, structureAdvanced } from './headless.ts'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {Drafts} from '../native/storage.js'
import {blank,clip,note,uid} from '../domain/score.js'
import {unzipSync,strFromU8} from 'fflate'
import {gunzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {headSince,rangeError} from '../domain/sound-plan.ts'
import {skinPath} from '../domain/head-skin.ts'

mkdirSync('test-output',{recursive:true})
const profile=mkdtempSync(resolve('test-output/structure-range-'))
console.log(profile)
const project={...blank(),name:'晚风练习曲',revision:uid(),gameVersion:'1.21.5'}
project.tracks[0].clips.push(clip(0,28,[6,10,13,18,13,10,6].map((k,i)=>note(i*4,0,k))))
writeFileSync(join(profile,'preferences.json'),JSON.stringify({directory:profile,auto:false}))
await new Drafts(join(profile,'drafts')).write({format:'RSNote-prototype-1',schema:1,project,view:{z:16,writing:false}})
const app=await launchElectron({profile})
try {
const p=await app.firstWindow()
await structureAdvanced(p)
p.setDefaultTimeout(5000)
const errors:string[]=[]
p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
p.on('dialog',async d=>{errors.push(d.message());await d.dismiss()})
const destination=async (file:string)=>app.evaluate(({dialog},path)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:path})},join(profile,file))
const save=async(file:string,format:string)=>{
 await destination(file)
 await p.selectOption('#eng-format',format)
 await p.click('#eng-export')
 await p.waitForFunction(()=>!document.querySelector<HTMLButtonElement>('#eng-export').disabled,null,{timeout:30000})
 assert.match(await p.innerText('#eng-msg'),/已导出/)
 return readFileSync(join(profile,file))
}
const choose=(name:string)=>p.click('#eng-range label:has(input[value='+name+'])')
const shot=(name:string)=>p.screenshot({path:join(profile,name+'.png')})
await p.setViewportSize({width:1330,height:850})
await p.click('[data-a="recent:'+project.id+'"]')
await p.click('[data-a="engineering"]')
await p.waitForSelector('#eng-download')
await p.evaluate(()=>document.documentElement.dataset.theme='light')
await p.waitForTimeout(2100)
await shot('vanilla-light')
assert.equal(await p.isChecked('#eng-range input[value=vanilla]'),true)
const vanilla=unzipSync(await save('vanilla.zip','bundle'))
assert.ok(!vanilla['resources.zip'] && !vanilla['transparent-heads.zip'])
assert.ok(!gunzipSync(vanilla['structure.nbt']).includes('player_head'))
await choose('heads')
await p.click('#eng-closeup')
assert.match(await p.innerText('#eng-info'),/玩家头颅.*竖琴.*C4.*rsnote:note.harp.60.*底座.*合成单音/)
await p.waitForTimeout(350)
await shot('head-default')
assert.equal(await p.isVisible('#eng-hide-heads'),false)
assert.equal(await p.locator('#eng-detail').count(),0)
for(const v of ['1.19.3','1.19.4',headSince]) {
 await p.selectOption('#eng-target',v)
 assert.equal(await p.isDisabled('#eng-export'),!!rangeError('heads',v))
 if(rangeError('heads',v)) {
   assert.match(await p.innerText('#eng-issues'),/实验/)
   assert.equal(await p.isDisabled('#eng-play'),false)
   await p.waitForTimeout(350)
   await shot('blocked-'+v)
 }
}
await p.selectOption('#eng-target','1.21.9')
assert.equal(await p.inputValue('#eng-target'),'1.21.9')
await p.waitForSelector('[data-block=player_head] img')
await p.click('#eng-closeup')
await p.waitForTimeout(350)
await shot('head-speaker-light')
await p.click('#eng-listen label:has(input[value=source])')
await p.click('#eng-play')
await p.waitForFunction(()=>Number(document.querySelector<HTMLInputElement>('#eng-time').value)>0)
await p.click('#eng-listen label:has(input[value=output])')
await p.waitForFunction(()=>Number(document.querySelector<HTMLInputElement>('#eng-time').value)>2)
await p.click('#eng-play')
const bundle=unzipSync(await save('heads.zip','bundle'))
assert.ok(gunzipSync(bundle['structure.nbt']).includes('player_head'))
assert.ok(gunzipSync(bundle['music.litematic']).includes('rsnote:note.harp.60'))
const resources=unzipSync(bundle['resources.zip'])
const mapping=JSON.parse(strFromU8(resources['circuit.json']))
assert.equal(mapping.gameVersion,'1.21.9')
assert.equal(mapping.range,'heads')
const texture=skinPath(mapping.mapping[0].texture)
assert.ok(resources[texture])
assert.ok(unzipSync(bundle['transparent-heads.zip'])[texture])
assert.ok(resources['assets/rsnote/sounds/circuit/note.harp.60.ogg'])
const standalone=unzipSync(await save('pack.zip','pack'))
assert.deepEqual(standalone['assets/rsnote/sounds.json'],resources['assets/rsnote/sounds.json'])
for (const files of [resources,standalone]) {
  for(const e of JSON.parse(strFromU8(files['circuit.json'])).mapping) {
    const bytes=files['assets/rsnote/sounds/circuit/'+e.event.slice(7)+'.ogg']
    assert.equal(strFromU8(bytes.subarray(0,4)),'OggS')
    assert.equal(createHash('sha256').update(bytes).digest('hex'),e.sha256)
  }
}
const toggleHead = p.locator('#eng-hide-heads')
assert.equal(await toggleHead.isChecked(),false)
await toggleHead.press('Space')
assert.equal(await toggleHead.isChecked(),true)
assert.equal(await p.isDisabled('#eng-closeup'),true)
await p.waitForTimeout(200)
await shot('heads-hidden')
const hidden = unzipSync(await save('hidden.zip','bundle'))
assert.ok(!hidden['transparent-heads.zip'])
assert.deepEqual(gunzipSync(hidden['structure.nbt']),gunzipSync(bundle['structure.nbt']))
const transparent = unzipSync(bundle['transparent-heads.zip'])[texture]
assert.deepEqual(unzipSync(hidden['visible-heads.zip'])[texture],resources[texture])
const hiddenResources = unzipSync(hidden['resources.zip'])
assert.deepEqual(hiddenResources[texture],transparent)
assert.deepEqual(hiddenResources['assets/rsnote/sounds.json'],resources['assets/rsnote/sounds.json'])
assert.match(strFromU8(hidden['使用说明.txt']),/visible-heads\.zip/)
assert.deepEqual(unzipSync(await save('hidden-resources.zip','pack'))[texture],transparent)
await toggleHead.uncheck()
assert.equal(await p.isDisabled('#eng-closeup'),false)
await p.evaluate(()=>document.documentElement.dataset.theme='dark')
await p.setViewportSize({width:760,height:800})
await p.click('#eng-closeup')
await p.waitForTimeout(300)
await shot('heads-dark-narrow')
assert.ok(await p.locator('#engineering').evaluate(el=>el.scrollWidth<=el.clientWidth))
await p.keyboard.press('Escape')
await p.click('[data-a=engineering]')
assert.equal(await p.isChecked('#eng-range input[value=vanilla]'),true)
assert.equal(await p.inputValue('#eng-target'),'1.21.5')
await p.setViewportSize({width:1330,height:850})
await p.keyboard.press('Escape')
await p.evaluate(async()=>{const path='./session.js'; const state=(await import(path)).state; state.p.tracks[0].clips[0].ns[0].k=-18})
await p.click('[data-a=engineering]')
await choose('extended')
assert.equal(await p.locator('#eng-issues .eng-error').count(),0)
assert.ok(await p.isVisible('#eng-changed'))
await p.click('#eng-changed')
assert.match(await p.innerText('#eng-info'),/C2.*底座/)
await p.waitForTimeout(350)
await shot('extended-dark')
const extended=unzipSync(await save('extended.zip','bundle'))
assert.ok(unzipSync(extended['resources.zip'])['assets/minecraft/sounds.json'])
await p.click('#eng-apply')
await p.keyboard.press('Escape')
await destination('song.rsn')
await p.keyboard.press('Control+s')
await p.waitForFunction(async()=>{const path='./session.js';return !(await import(path)).state.dirty})
const saved=JSON.parse(readFileSync(join(profile,'song.rsn'),'utf8')).project
assert.equal(saved.buildRange,'extended')
assert.equal(saved.tracks[0].clips[0].ns[0].k,-18)
await p.keyboard.press('Control+z')
await p.click('[data-a=engineering]')
assert.equal(await p.isDisabled('#eng-export'),true)
assert.equal(await p.locator('#eng-issues .eng-error').count(),1)
await p.click('#eng-issues button:first-child')
await p.waitForSelector('#engineering',{state:'detached'})
assert.deepEqual(await p.evaluate(async()=>{const path='./session.js';return (await import(path)).state.selected}),[project.tracks[0].clips[0].ns[0].id])
// Reuse synthetic tones from the first delivery as two recordings. The old
// project has no explicit range and must retain its custom sounds.
const samples=[60,72].map(root=>{
  const ogg=Buffer.from(resources['assets/rsnote/sounds/circuit/note.harp.'+root+'.ogg'])
  return {id:'harp',root,name:'测试竖琴',file:root+'.ogg',source:'测试',license:'测试',
    original:ogg.toString('base64'),ogg:ogg.toString('base64'),sha256:createHash('sha256').update(ogg).digest('hex')}
})
await p.evaluate(async samples=>{
  const path='./session.js',audio='./audio.js'
  const {state}=await import(path)
  state.p.samples=samples
  delete state.p.buildRange
  state.p.tracks[0].clips[0].ns[0].k=6
  state.range=null
  await (await import(audio)).replaceBank(samples)
},samples)
await p.click('[data-a=engineering]')
assert.equal(await p.isChecked('#eng-range input[value=legacy]'),true)
await choose('vanilla')
assert.equal(await p.locator('#eng-format option[value=pack]').evaluate(o=>o.hasAttribute('hidden')),true)
await choose('heads')
await p.click('#eng-closeup')
assert.match(await p.innerText('#eng-info'),/原音录音.*MIDI 60.*无移调/)
await p.waitForTimeout(350)
await shot('recordings-dark')
const recorded=unzipSync(await save('recordings.zip','bundle'))
const recordedPack=unzipSync(recorded['resources.zip'])
const entries=JSON.parse(strFromU8(recordedPack['circuit.json'])).mapping
for (const [key,root,shift] of [[60,60,0],[64,60,4],[67,72,-5],[72,72,0]]) {
  const entry=entries.find(e=>e.event==='rsnote:note.harp.'+key)
  assert.deepEqual([entry.root,entry.shift,entry.sourceHash],[root,shift,samples.find(s=>s.root===root).sha256])
}
await p.keyboard.press('Escape')
await p.evaluate(async()=>{
  const path='./session.js',audio='./audio.js'
  const {state}=await import(path)
  for (const sample of state.p.samples) sample.unpitched=true
  await (await import(audio)).replaceBank(state.p.samples)
})
await p.click('[data-a=engineering]')
await choose('extended')
assert.ok(await p.isEnabled('#eng-export'))
await choose('heads')
await p.click('#eng-closeup')
assert.match(await p.innerText('#eng-info'),/无固定音高录音 · 原速/)
assert.deepEqual(errors,[])
}finally{await app.close()}
