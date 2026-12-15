import { keys,rowTop,rowMidi } from './roll-pitch.ts';
import { state } from './session.js';
import { clipSpans, vis, heard, fmt, midi } from '../domain/score.js';
import { trackColor, visibleTrack } from './roll-tracks.ts';
import { voiceName } from './instruments.js';
import { drumKey } from './workspace.js';
import { esc } from './dom.js';
import { rollDrag } from './roll-drag.ts';
import { resizePreview } from './articulation.js';

type Note = { id:string;t:number;k:number;i:number;tail?:object };
export type Part = {note:Note;r:number;span:number;end:number;maxEnd:number;lane:number;lanes:number;offset?:{dt:number;dk:number}};
type Row = Part[];

// Connected intervals share one lane scale. Reuse a lane as soon as its note ends,
// so a long hold under many adjacent notes doesn't consume a lane per onset.
export function stackRow(row:Row){
 row.sort((a,b)=>a.note.t-b.note.t||a.r-b.r);
 let ends:number[]=[], start=0, maxEnd=0;
 function finish(to:number){
   const unused=ends[0]===0?1:0;
   for(let j=start;j<to;j++){
     row[j].lanes=ends.length-unused;
     row[j].lane-=unused;
   }
   start=to;
   ends=[];
 }
 row.forEach((h,i)=>{
   if(h.note.t>=maxEnd) finish(i);
   const ink=h.r===state.focus;
   if(!ink&&!ends.length)ends.push(0);
   let lane=ends.findIndex((end,j)=>(ink||j!==0)&&end<=h.note.t);
   if(lane<0) lane=ends.length;
   ends[lane]=h.end;
   h.lane=lane;
   h.maxEnd=maxEnd=Math.max(maxEnd,h.end);
 });
 finish(row.length);
}
function intersect(row:Row,from:number,to:number){
 let lo=0, hi=row.length;
 while(lo<hi){
   const m=(lo+hi)>>>1;
   if(row[m].maxEnd<=from)lo=m+1;else hi=m;
 }
 const hits:Part[]=[];
 for(let i=lo;i<row.length && row[i].note.t<to;i++)if(row[i].end>from)hits.push(row[i]);
 return hits;
}
let rows:Row[] | undefined;
let elements = new Map<string,HTMLElement>();
let dense=false, viewportWidth=0;
export function resetScore(){
 rows=undefined;
 elements.clear();
 closeParts();
}
export function viewportParts(width:number){
 viewportWidth=width;
 if(!rows){
   rows=Array.from({length:keys},()=>[]);
   const score=state.before && state.trial?state.trial.s:state.p;
   score.tracks.forEach((track,r:number)=>{
    if(!visibleTrack(r))return;
    for(const c of track.clips){
      const spans=clipSpans(c);
      for(const n of c.ns)if(vis(c,n)){
        const span=spans.get(n.id)??1;
        rows[midi(n.k,n.i)].push({note:n,r,span,end:n.t+span,lane:0,lanes:1,maxEnd:0});
      }
    }
   });
   rows.forEach(stackRow);
 }
 const from=state.scroll/state.z,to=(state.scroll+width)/state.z;
 let parts=rows.flatMap(row=>intersect(row,from,to));
 const drag=rollDrag();
 if(drag?.moved && drag.resize){
   const {n}=drag.resize;
   const {ticks,note}=resizePreview(drag.resize,drag.dt);
   parts=parts.filter(h=>h.note.id!==n.id);
   if(n.t<to && n.t+ticks>from){
     const original=intersect(rows[midi(n.k,n.i)],n.t,n.t+1).find(h=>h.note.id===n.id);
     if(original)parts.push({...original,note,span:ticks,end:n.t+ticks});
   }
 } else if(drag?.moved && (drag.dt || drag.dk)){
   const selected=new Set(drag.selection);
   const {dt,dk}=drag;
   parts=parts.filter(h=>!selected.has(h.note.id));
   for(const row of rows){
     for(const h of intersect(row,from-dt,to-dt)){
       if(selected.has(h.note.id))parts.push({...h,offset:{dt,dk}});
     }
   }
 }
 dense=parts.length>1400;
 return {parts,dense,empty:rows.every(row=>!row.length)};
}
export function bounds(h:Part){
 const {rowH,z,scroll}=state;
 const {dt,dk}=h.offset??{dt:0,dk:0};
 return {left:(h.note.t+dt)*z-scroll,top:rowTop(midi(h.note.k,h.note.i)+dk)+1,width:Math.max(1,h.span*z-Math.min(1.4,z*.18)),height:rowH-2}
}
export function blend(h:Part){
 if((!state.gallery&&h.r!==state.focus)||h.lanes<2)return ''
 const m=midi(h.note.k,h.note.i)
 return intersect(rows[m],h.note.t,h.end).filter(o=>o.r!==h.r&&(h.r===state.focus||o.r!==state.focus)).map(o=>{
  const a=Math.max(o.note.t,h.note.t),b=Math.min(o.end,h.end)
  return '<span class="ink-blend" style="--under:'+trackColor(o.r)+';left:'+((a-h.note.t)*state.z)+'px;width:'+((b-a)*state.z)+'px"></span>'
 }).join('')
}
export function bindRoll(grid:HTMLElement,parts:Part[],selected:Set<string>){
 closeParts();
 elements=new Map(Array.from(grid.querySelectorAll<HTMLElement>('[data-n]'),el=>[el.dataset.n,el]));
 if(!dense)return;
 const canvas=document.createElement('canvas');
 canvas.width=grid.clientWidth;
 canvas.height=Math.ceil(state.rowH*keys);
 canvas.style.cssText='position:absolute;inset:0;pointer-events:none';
 canvas.setAttribute('aria-hidden','true');
 grid.append(canvas);
 canvas.style.zIndex='0';
 const g=canvas.getContext('2d')!;
 for(const h of [...parts].sort((a,b)=>Number(a.r===state.focus)-Number(b.r===state.focus))){
   const {left,top,width,height}=bounds(h);
   g.globalAlpha=state.gallery||h.r===state.focus?1:.52;
   g.fillStyle=trackColor(h.r);
   g.fillRect(Math.floor(left),top,Math.max(1,Math.ceil(left+width)-Math.floor(left)),height);
   if(selected.has(h.note.id)){
    g.strokeStyle='#232329';
    g.strokeRect(left,top,width,height);
   }
 }
}

function under(grid:Element,e:MouseEvent){
 if(!rows)return [];
 const rect=grid.getBoundingClientRect();
 const y=e.clientY-rect.top, k=rowMidi(y);
 if(!rows[k])return [];
 const px=e.clientX-rect.left;
 const from=dense||state.z<1?Math.floor(px):px;
 const to=dense||state.z<1?from+1:px+.000001;
 return intersect(rows[k],(from+state.scroll)/state.z,(to+state.scroll)/state.z)
   .sort((a,b)=>a.r-b.r||a.note.t-b.note.t);
}
export function overviewHit(grid:Element|null,e:MouseEvent){
 if(!grid)return;
 const hits=under(grid,e).filter(h=>h.r===state.focus);
 const el=(e.target as Element).closest<HTMLElement>('[data-n]');
 const y=e.clientY-grid.getBoundingClientRect().top;
 return hits.find(h=>h.note.id===el?.dataset.n) ??
 hits.find(h=>{const b=bounds(h);return y>=b.top&&y<b.top+b.height}) ??
 hits.find(h=>h.r===state.focus)??hits[0];
}
export function ambiguousTarget(grid:Element,e:MouseEvent){
 const hits=under(grid,e).filter(h=>h.r===state.focus);
 return hits.length>1 && (hits.some(h=>bounds(h).height<3) || hits.some((h,j)=>j && h.r===hits[j-1].r));
}
export function noteTarget(el:Element,e:MouseEvent){
 const grid=el.closest('#grid');
 if(!grid)return;
 const hit=overviewHit(grid,e);
 return hit && {dataset:{n:hit.note.id,span:String(hit.span),track:String(hit.r)}};
}
export function overviewSelection(rect:DOMRect){
 const grid=document.querySelector('#grid');
 if(!rows||!grid)return [];
 const {left,top}=grid.getBoundingClientRect();
 return rows.flatMap((row,k)=>{
   const y=top+rowTop(k);
   if(y>rect.bottom||y+state.rowH<rect.top)return [];
   return intersect(row,(rect.left-left+state.scroll)/state.z,(rect.right-left+state.scroll)/state.z)
    .filter(h=>h.r===state.focus).map(h=>h.note.id);
 });
}

let popup:HTMLElement, signature='';
export function closeParts(){
 popup?.remove();
 signature='';
}
export function hoverParts(grid:Element,e:MouseEvent){
 const hits=under(grid,e);
 if(!hits.length){closeParts();return}
 const key=hits.map(h=>h.note.id).join(',');
 if(signature===key)return;
 closeParts();
 signature=key;
 popup=document.createElement('div');
 popup.id='roll-parts';
 popup.style.pointerEvents='none';
 popup.setAttribute('role','group');
 popup.setAttribute('aria-label','当前音高的声部');
 popup.innerHTML='<small>MIDI '+midi(hits[0].note.k,hits[0].note.i)+'　·　'+hits.length+' 个音符</small>';
 for(const h of hits){
   const b=document.createElement('button'),n=h.note;
   b.style.setProperty('--part',trackColor(h.r));
   b.innerHTML=`<b>${h.r+1}　${esc(state.p.tracks[h.r].name)}</b><span>${esc(voiceName(n.i))}　${drumKey(n.k,n.i)}</span><small>${fmt(n.t)} · ${h.span} 刻</small>`;
   b.tabIndex=-1;
   b.querySelector('small').textContent+=!state.gallery&&h.r===state.focus?'　·　写入轨':'　·　只读';
   popup.append(b);
 }
 document.body.append(popup);
 const rect=grid.getBoundingClientRect();
 const y=rect.top+rowTop(midi(hits[0].note.k,hits[0].note.i));
 popup.style.left=Math.max(4,Math.min(innerWidth-popup.offsetWidth-6,e.clientX-30))+'px';
 popup.style.top=(y>popup.offsetHeight+5?y-popup.offsetHeight:y+state.rowH)+'px';
}
document.addEventListener('pointerdown',e=>{if(!(e.target as Element).closest('#roll-parts'))closeParts()});
document.addEventListener('keydown',()=>closeParts());
document.addEventListener('wheel',e=>{if(!(e.target as Element).closest('#roll-parts'))closeParts()});
document.addEventListener('pointerleave',closeParts);
window.addEventListener('blur',closeParts);

let lit:HTMLElement[]=[];
export function lightParts(grid:HTMLElement){
 const tick=Math.floor(state.cursor);
 if(!rows||grid.dataset.pulse===String(tick))return;
 grid.dataset.pulse=String(tick);
 for(const el of lit){
  el.classList.remove('sounding');
  if(el.hasAttribute('data-chord'))el.textContent='—';
  if(el.classList.contains('live-note'))el.remove();
 }
 lit=[];
 const names=new Map<number,string[]>();
 function light(el:HTMLElement){
   if(!el)return;
   el.classList.add('sounding');
   lit.push(el);
 }
 for(const row of rows){
   let sounding=false;
   for(const h of intersect(row,tick,tick+1)){
    if(state.mode==='ref'||!heard(h.r,state.p))continue;
    const {note:n,r}=h;
    const chord=names.get(r)??[];
    chord.push(drumKey(n.k,n.i));
    names.set(r,chord);
    sounding=true;
    const tile=elements.get(n.id);
    if(tile)light(tile);
    else if(dense){
     const b=bounds(h);
     if(b.left+b.width<0||b.left>viewportWidth)continue;
     const live=document.createElement('i');
     live.className='tile live-note'+(r===state.focus?' ink-track':'');
     live.style.cssText=`pointer-events:none;left:${b.left}px;top:${b.top}px;width:${b.width}px;height:${b.height}px;--tone:${trackColor(r)}`;
     grid.append(live);
     light(live);
    }
   }
   if(sounding){
    const key=document.querySelector<HTMLElement>(`[data-midi="${midi(row[0].note.k,row[0].note.i)}"]`);
    light(key);
   }
 }
 for(const [r,chord] of names){
  const el=document.querySelector<HTMLElement>(`[data-chord="${r}"]`);
  if(!el)continue;
  el.textContent=chord.reverse().join(' ');
  light(el);
 }
}
