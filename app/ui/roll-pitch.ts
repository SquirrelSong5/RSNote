import { midi, keyFor, pitch } from '../domain/score.js';
import { state } from './session.js';
import { voiceName } from './instruments.js';
import { render } from './workspace.js';
import { esc, btn, tip } from './dom.js';

export const keys=128;
let freeProject:object;
const limitedByDefault = () =>
  state.p.buildSoundScheme ? state.p.buildSoundScheme === 'vanilla' : state.p.buildRange === 'vanilla';
export function rangeButton(){
  if(!limitedByDefault()){
    if (!state.p.buildSoundScheme) freeProject=undefined;
    return '';
  }
  const locked=freeProject!==state.p;
  return btn('rollRange',locked?'原版 25 档':'自由写音',locked?'切换写入音高范围 · 工程播放方案保持':'限制写入音高为当前音色的原版 25 档','roll-range',!!state.trial,!locked);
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
 tip('超出当前音色的原版 25 档 · 点击轨头「原版 25 档」切换自由写音');
 return false;
}
export function tuning(k:number,i:number){
 return inRange(k)?'调音 '+k+' 次':'MIDI '+midi(k,i)+' · 超出原版音域';
}
export function noteLabel(k:number,i:number){
 return [7,8,9].includes(i)&&inRange(k)?'调音 '+k:pitch(k,i);
}
export function revealNote(ids = state.selected.length === 1 ? state.selected : []){
 if(!state.writing||!ids.length)return;
 const tiles=ids.map(id=>document.querySelector<HTMLElement>('#grid [data-n="'+CSS.escape(id)+'"]'));
 if(!tiles[0])return;
 const box=document.getElementById('lower');
 const [anchor,...related]=tiles.filter(Boolean).map(tile=>tile.getBoundingClientRect());
 const view=box.getBoundingClientRect();
 let top=Math.min(anchor.top,...related.map(rect=>rect.top));
 let bottom=Math.max(anchor.bottom,...related.map(rect=>rect.bottom));
 if(bottom-top>box.clientHeight){
   top=anchor.top;
   bottom=anchor.bottom;
 }
 if(top<view.top||bottom>view.top+box.clientHeight)box.scrollTop+=(top+bottom)/2-view.top-box.clientHeight/2;
}

export function rowTop(m:number){
  return (keys-1-m)*state.rowH;
}
export function rowMidi(y:number){
  return keys-1-Math.floor(y/state.rowH);
}
export function piano(inst:number){
  let keyboard='',lines='';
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
    lines+=`<div class="pitch${cls}"></div>`;
  }
  return {keyboard,lines};
}
let project:object,center:number, height:number,focus:number,lastView:number,wasWriting=false;
export function leavePiano(){wasWriting=false}
// Restore the user's pitch when panning or returning from the arrangement.
// Start on the busiest octave range, not on the highest MIDI key.
export function positionPiano(box:HTMLElement,parts:{note:{k:number;i:number};r:number}[]){
  const oldHeight=height;
  if(box.querySelector('#roll')&&oldHeight)center=(box.scrollTop+lastView/2)/oldHeight;
  lastView=box.clientHeight;
  state.rowH=height=Math.min(28,Math.max(15,Math.floor(box.clientHeight/30)));
  box.style.setProperty('--keyH',height+'px');
  const track=state.p.tracks[state.focus];
  const half=box.clientHeight/(height*2);
  if(project!==state.p || focus!==state.focus || !center || !wasWriting){
    wasWriting=true;
    const pitches=parts.filter(h=>h.r===state.focus).map(({note:n})=>midi(n.k,n.i));
    const mid=pitches.length?pitches[Math.floor(pitches.length/2)]:midi(12,track.i);
    const target=keys-.5-mid;
    if(project!==state.p || !center || Math.abs(center-target)>half-1){
      const all=parts.map(({note:n})=>midi(n.k,n.i));
      const low=all.reduce((a,b)=>Math.min(a,b),mid),high=all.reduce((a,b)=>Math.max(a,b),mid);
      const first=pitches[0]??mid,last=pitches.at(-1)??mid;
      center=high-low+3<=half*2?keys-.5-(low+high)/2:
        last-first+3<=half*2?keys-.5-(first+last)/2:target;
    }
    project=state.p;
    focus=state.focus;
  }
  return Math.round((center-half)*height);
}
