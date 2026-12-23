import { midi, keyFor, pitch } from '../domain/score.js';
import { state } from './session.js';
import { voiceName } from './instruments.js';
import { render, viewWidth } from './workspace.js';
import { findParts, ownNotes, partRow } from './roll-notes.ts';
import { esc, btn, tip } from './dom.js';

export const keys=128;
let freeProject:object;
export const limitedByDefault = () =>
  state.p.buildSoundScheme ? state.p.buildSoundScheme === 'vanilla' : state.p.buildRange === 'vanilla';
/** Whether the 25-pitch limit applies, and whether it is on. */
export function rangeLock(){
  if(!limitedByDefault()){
    if (!state.p.buildSoundScheme) freeProject=undefined;
    return undefined;
  }
  return freeProject!==state.p;
}
export function rangeButton(){
  const locked=rangeLock();
  if(locked===undefined)return '';
  return btn('rollRange',locked?'原版 25 档':'自由写音',locked?'放开写入音高 · 游戏声音不变':'只写原版音域（25 个音）','roll-range',!!state.trial,!locked);
}
export function toggleRange(){
 freeProject=freeProject===state.p?undefined:state.p;
 render();
 document.querySelector<HTMLElement>('[data-a=rollRange]')?.focus();
}
export function inRange(k:number){return k>=0&&k<=24}
export function writable(k:number){
 return !limitedByDefault()||freeProject===state.p||inRange(k);
}
export function allowWrite(k:number){
 if(writable(k))return true;
 tip('超出原版音域（25 个音）。要写这个音，在「游戏声音」里选「允许资源包」');
 return false;
}
export function tuning(k:number,i:number){
 return inRange(k)?'调音 '+k+' 次':'MIDI '+midi(k,i)+' · 超出原版音域';
}
export function noteLabel(k:number,i:number){
 return [7,8,9].includes(i)&&inRange(k)?'调音 '+k:pitch(k,i);
}
export function revealNote(ids = state.selected.length === 1 ? state.selected : []){
 const box=document.getElementById('lower');
 if(!state.writing||!ids.length)return;
 const rows=findParts(ids).map(h=>rowTop(partRow(h)));
 if(!rows.length)return;
 let top=Math.min(...rows),bottom=Math.max(...rows)+state.rowH;
 if(bottom-top>box.clientHeight){top=rows[0];bottom=top+state.rowH}
 if(top<box.scrollTop||bottom>box.scrollTop+box.clientHeight)box.scrollTop=(top+bottom-box.clientHeight)/2;
}

export function rowTop(m:number){
  return (keys-1-m)*state.rowH;
}
export function rowMidi(y:number){
  return keys-1-Math.floor(y/state.rowH);
}
export function piano(inst:number){
  let keyboard='';
  for(let m=keys-1;m>=0;m--){
    const k=keyFor(m,inst),label=pitch(k,inst);
    const limited=limitedByDefault();
    const cls=(label.includes('♯')?' sharp':'')+(limited?(inRange(k)?' native-key':' outside-key'):'');
    const detail=tuning(k,inst);
    const title='试听 '+esc(voiceName(inst))+' · '+label+' · '+detail;
    const sharp=(m:number)=>[1,3,6,8,10].includes(m%12)
    const above=!sharp(m)&&m<127&&sharp(m+1)?.5:0
    const below=!sharp(m)&&m>0&&sharp(m-1)?.5:0
    const octave=m%12===0
    const offset=keys-1-m-above
    const height=1+above+below
    keyboard+='<button type="button" tabindex="'+(m===60?'0':'-1')+'" class="pkey'+cls+(octave?' octave':'')+'" style="top:calc('+offset+' * var(--keyH));height:calc('+height+' * var(--keyH));--above:'+above+'" data-midi="'+m+'" data-a="hear:'+k+'" data-tip="'+title+'" aria-label="'+title+'"><span>'+label+'</span></button>'
  }
  return keyboard;
}
let project:object,center:number,height:number,focus:number,lastView:number,wasWriting=false;
export function leavePiano(){wasWriting=false}
/** Row height chosen with Alt + wheel. Undefined follows the window height. */
let rowZoom:number|undefined;
export function zoomRows(factor:number,clientY:number){
  const box=document.getElementById('lower');
  const y=clientY-box.getBoundingClientRect().top;
  const row=(box.scrollTop+y)/state.rowH;
  const next=Math.min(44,Math.max(8,(rowZoom??state.rowH)*factor));
  if(next===rowZoom)return false;
  rowZoom=next;
  const rowH=Math.round(next);
  if(rowH===state.rowH)return false;
  center=row+(box.clientHeight/2-y)/rowH;
  pending=true;
  return true;
}
let pending=false;
// Keep the pitch in the middle when the height changes or the arrangement
// closes. Start on the notes in view, not on the highest MIDI key.
export function positionPiano(box:HTMLElement){
  if(height&&!pending)center=(box.scrollTop+lastView/2)/height;
  const rowH=Math.round(rowZoom??Math.min(28,Math.max(15,Math.floor(box.clientHeight/30))));
  const same=rowH===height&&lastView===box.clientHeight&&!pending;
  pending=false;
  lastView=box.clientHeight;
  state.rowH=height=rowH;
  if(!same)box.style.setProperty('--keyH',height+'px');
  const half=box.clientHeight/(height*2);
  if(project===state.p&&focus===state.focus&&center&&wasWriting){
    if(!same)box.scrollTop=Math.round((center-half)*height);
    return;
  }
  wasWriting=true;
  const width=viewWidth();
  const own=ownNotes(state.scroll/state.z,(state.scroll+width)/state.z).map(partRow);
  const mid=own.length?own[Math.floor(own.length/2)]:midi(12,state.p.tracks[state.focus].i);
  const target=keys-.5-mid;
  if(project!==state.p||!center||Math.abs(center-target)>half-1){
    let low=mid,high=mid;
    for(const m of own){low=Math.min(low,m);high=Math.max(high,m)}
    center=high-low+3<=half*2?keys-.5-(low+high)/2:target;
  }
  project=state.p;
  focus=state.focus;
  box.scrollTop=Math.round((center-half)*height);
}
