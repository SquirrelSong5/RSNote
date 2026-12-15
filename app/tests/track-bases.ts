import { launchElectron } from './headless.ts';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { resolve,join } from 'node:path';
import { blank,track,note,clip,keyFor,uid } from '../domain/score.js';
import { buildCircuit } from '../domain/circuit.ts';
import { Drafts } from '../native/storage.js';

mkdirSync('test-output',{recursive:true});
const dir=mkdtempSync(resolve('test-output/base-map-'));
console.log(dir);
writeFileSync(join(dir,'preferences.json'),JSON.stringify({directory:dir,auto:false}));
const drafts=new Drafts(join(dir,'drafts'));
const project={...blank(),name:'远近的琴声',gameVersion:'26.1.2',revision:uid(),buildRange:'extended' as const};
const lead=track('钢琴和弦',1),other=track('保留的音色',0);
lead.clips=[clip(0,48,[24,50,76,102].flatMap(m=>[0,8,16,24,32].map(t=>note(t,1,keyFor(m,1)))))];
other.clips=[clip(0,48,[note(1,0,12)])];
project.tracks=[lead,other,track('空轨',2)];
const heads={...structuredClone(project),id:uid(),revision:uid(),name:'头颅映射',buildRange:'heads' as const};
for(const p of [project,heads])await drafts.write({format:'RSNote-prototype-1',schema:1,project:p,view:{z:25,cursor:0,writing:true}});
const app=await launchElectron({profile:dir});
try{
 const p=await app.firstWindow();
 await p.context().setOffline(true);
 const errors:string[]=[];
 p.on('pageerror',e=>errors.push(e.message));
 p.on('dialog',async d=>{errors.push(d.message());await d.dismiss()});
 p.setDefaultTimeout(6000);
 const click=(a:string)=>p.click('[data-a="'+a+'"]');
 const shot=(name:string)=>p.screenshot({path:join(dir,name+'.png'),animations:'disabled'});
 const tile = (id: string) => p.locator(`#grid [data-n="${id}"]`);
 const focused = () => p.locator('#trackList .lane.focused').getAttribute('data-r');
 const projectSnapshot = () => p.evaluate(async () => {
  const session = './session.js';
  return (await import(session)).state.p;
 });
 async function hit(id: string) {
  await tile(id).scrollIntoViewIfNeeded();
  const rect = await tile(id).boundingBox();
  assert.ok(rect);
  const point = { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
  await p.mouse.move(point.x, point.y);
  return tile(id).evaluate(async (note, point) => {
   const session = './session.js';
   const { state } = await import(session);
   const lower = document.querySelector('#lower')!;
   const view = lower.getBoundingClientRect();
   const target = document.elementFromPoint(point.x, point.y);
   const hint = document.querySelector('#hint')!;
   return {
    point,
    insideRoll: point.x >= view.left && point.x < view.left + lower.clientWidth &&
     point.y >= view.top && point.y < view.top + lower.clientHeight,
    focus: state.focus,
    zoom: state.z,
    scrollX: state.scroll,
    scrollY: lower.scrollTop,
    targetClass: target?.className,
    targetNote: target?.closest<HTMLElement>('[data-n]')?.dataset.n ?? null,
    targetInGrid: !!target?.closest('#grid'),
    tilePointerEvents: getComputedStyle(note).pointerEvents,
    hintPointerEvents: getComputedStyle(hint).pointerEvents,
    hintOpen: hint.matches(':popover-open'),
   };
  }, point);
 }
 const first=p.locator('#trackList [data-r="0"]');
 const bases=()=>first.locator('[data-base]').evaluateAll(els=>els.map(el=>el.getAttribute('data-base')).sort());
 const expected=(q:typeof project|typeof heads)=>{
  const plan=buildCircuit(q);
  const notes=plan.blocks.filter(b=>b.r===0&&b.id==='note_block');
  assert.equal(notes.length,20);
  return [...new Set(notes.map(b=>plan.blocks.find(o=>o.x===b.x&&o.z===b.z&&o.y===b.y-1).id))].sort();
 };
 await p.setViewportSize({width:1440,height:900});
 await click('recent:'+project.id);
 await p.waitForSelector('#grid');
 await p.waitForSelector('#toast',{state:'hidden'});
 const before=expected(project);
 console.log({before});
 assert.equal(before.length,4);
 assert.deepEqual(await bases(),before);
 assert.equal(await first.locator('.base-live').count(),4);
 assert.equal(await p.locator('#trackList [data-r="2"] [data-base]').count(),0);
 await first.locator('.base-list').hover();
 await p.waitForSelector('#hint');
 assert.match(await p.locator('#hint').innerText(),/C1/);
 assert.equal(await p.locator('#hint .material-band.base-live').count(),4);
 await shot('01-extended');
 await p.mouse.move(1,1);
 await click('arrange');
 assert.deepEqual(await bases(),before);
 assert.equal(await first.locator('.base-live').count(),4);
 await shot('02-arrangement');
 await click('write');
 await tile(lead.clips[0].ns[0].id).click();
 assert.equal(await first.locator('.base-selected').count(),1);
 const otherId = other.clips[0].ns[0].id;
 const readonly = await hit(otherId);
 assert.equal(await focused(), '0');
 assert.equal(readonly.focus, 0);
 assert.equal(readonly.insideRoll, true);
 assert.equal(readonly.targetInGrid, true);
 assert.equal(readonly.targetNote, null);
 assert.equal(readonly.tilePointerEvents, 'none');
 assert.equal(readonly.hintPointerEvents, 'none');
 assert.equal(readonly.hintOpen, false);
 const prior = await projectSnapshot();
 await p.mouse.click(readonly.point.x, readonly.point.y, { button: 'right' });
 assert.equal(await focused(), '0');
 assert.deepEqual(await projectSnapshot(), prior);

 const rail = p.getByRole('group', { name: '选择音轨 ' + other.name, exact: true });
 await rail.getByText(other.name, { exact: true }).click();
 assert.equal(await focused(), '1');
 const editable = await hit(otherId);
 assert.equal(editable.focus, 1);
 assert.equal(editable.zoom, readonly.zoom);
 assert.equal(editable.insideRoll, true);
 assert.equal(editable.tilePointerEvents, 'auto');
 assert.equal(editable.targetNote, otherId);
 assert.equal(editable.hintOpen, false);
 writeFileSync(join(dir, 'pointer-hits.json'), JSON.stringify({ readonly, editable }, null, 2));
 await tile(otherId).click();
 assert.equal(await tile(otherId).evaluate(note => note.classList.contains('chosen')), true);
 await p.keyboard.press('Delete');
 const changed=structuredClone(project);
 changed.tracks[1].clips=[];
 assert.notDeepEqual(await bases(),before);
 assert.deepEqual(await bases(),expected(changed));
 console.log({released:await bases()});
 await click('undo');
 assert.deepEqual(await bases(),before);
 await click('redo');
 assert.deepEqual(await bases(),expected(changed));
 await click('undo');
 await p.setViewportSize({width:1020,height:660});
 await p.waitForSelector('#toast',{state:'hidden'});
 assert.equal(await first.locator('.base-count').innerText(),'4 种');
 await first.locator('.base-list').focus();
 assert.equal(await first.locator('.base-list').evaluate(el => el === document.activeElement), true);
 await first.locator('.base-list').press('Shift+F10');
 assert.ok(await p.locator('[data-a="instrument:0"]').isVisible());
 await p.keyboard.press('Escape');
 await p.locator('#popup').waitFor({ state: 'hidden' });
 await first.locator('.base-list').hover();
 await p.waitForSelector('#hint');
 assert.equal(await p.locator('#hint .material-band').count(),4);
 await shot('03-compact');
 await click('home');
 await click('recent:'+heads.id);
 await p.waitForSelector('#grid');
 assert.deepEqual(await bases(),expected(heads));
 assert.match(await first.locator('.base-list').getAttribute('data-tip'),/采样头颅/);
 await first.locator('.base-list').hover();
 await p.waitForSelector('#hint');
 await shot('04-heads');
 // Exercise the editor history boundary used by the structure settings dialog.
 const apply=async(settings:{gameVersion?:string;buildRange?:'extended'|'heads'})=>
  p.evaluate(async settings=>{
   const session='./session.js',history='./history.js';
   const {state}=await import(session),{update}=await import(history);
   update('保存结构设置',()=>Object.assign(state.p,settings));
  },settings);
 const detail=first.locator('.base-list');
 await apply({buildRange:'extended'});
 assert.deepEqual(await bases(),before);
 assert.doesNotMatch(await detail.getAttribute('data-tip'),/采样头颅/);
 await click('undo');
 assert.deepEqual(await bases(),expected(heads));
 await apply({gameVersion:'1.19.4'});
 assert.match(await detail.getAttribute('data-tip'),/实验功能/);
 await click('undo');
 await p.waitForFunction(()=>!document.querySelector('#trackList [data-r="0"] .base-list')?.getAttribute('data-tip')?.includes('实验功能'));
 assert.match(await detail.getAttribute('data-tip'),/采样头颅/);
 assert.deepEqual(errors,[]);
 console.log('Base mapping passed');
}finally{await app.close()}
