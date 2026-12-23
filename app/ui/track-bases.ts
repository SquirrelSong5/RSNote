import {trackSounds,type TrackBand,type SoundIssue} from '../domain/sound-plan.ts';
import {baseId} from '../domain/circuit-check.ts';
import {base,clipSpans,heard,pitch,keyFor} from '../domain/score.js';
import {btn,esc,ic} from './dom.js';
import {cube,voiceName} from './instruments.js';
import {state} from './session.js';

type Mapping=ReturnType<typeof trackSounds>;
type Span={start:number;end:number};
const timingCache=new WeakMap<Mapping,Map<string,Span[]>>();
let mapping:Mapping, ranges:Map<string,Span[]>;
type Example=SoundIssue & {count:number};
const warnings=new Map<number,Map<string,Example>>();
let last=-1;
let hint:HTMLElement;
let liveHint:HTMLElement[]=[];
let selected=new Set<string>();
let lights:{element:HTMLElement;spans:Span[]}[]=[];
const key=(r:number,slot:number)=>r+':'+slot;

// One sorted union per physical base. Adjacent/overlapping sustained notes
// keep the same light on. Seeking only requires a binary search per light.
function timings(score:typeof state.p,map:Mapping){
 const cached=timingCache.get(map);
 if(cached)return cached;
 const times=new Map<string,Span[]>();
 score.tracks.forEach((tr,r:number)=>{
  for(const c of tr.clips){
   const spans=clipSpans(c);
   for(const n of c.ns){
    const sound=map.byId.get(n.id);
    if(!sound)continue;
    const id=key(r,sound.slot);
    if(!times.has(id))times.set(id,[]);
    times.get(id).push({start:n.t,end:n.t+(spans.get(n.id)??1)});
   }
  }
 });
 for(const spans of times.values()){
  spans.sort((a,b)=>a.start-b.start);
  let j=0;
  for(const s of spans){
    const prev=spans[j-1];
    if(prev&&prev.end>=s.start)prev.end=Math.max(prev.end,s.end);
    else spans[j++]=s;
  }
  spans.length=j;
 }
 timingCache.set(map,times);
 return times;
}

export function prepareBases(){
 const score=state.before&&state.trial?state.trial.s:state.p;
 mapping=trackSounds(state.trial?{...score,revision:undefined}:score);
 warnings.clear();
 // Keep one example per cause, even if thousands of pitches fail.
 for(const issue of mapping.issues){
  if(!score.buildSoundScheme && !['target','pitch','slots','base','range'].includes(issue.code) &&
     !issue.code?.startsWith('recording-'))continue;
  const r=issue.r??-1;
  if(!warnings.has(r))warnings.set(r,new Map());
  const causes=warnings.get(r);
  const cause=issue.level+':'+issue.code;
  const existing=causes.get(cause);
  if(existing)existing.count++;
  else causes.set(cause,{...issue,count:1});
 }
 ranges=timings(score,mapping);
 selected=new Set();
 for(const id of state.selected){
  const e=mapping.byId.get(id);
  if(e)selected.add(key(e.r,e.slot));
 }
}

function issuesFor(r:number){
 const rank=(i:Example)=>i.level==='error'?0:i.code==='pack'?2:1;
 return [...(warnings.get(-1)?.values()??[]),...(warnings.get(r)?.values()??[])].sort((a,b)=>rank(a)-rank(b));
}
function describe(issue:Example){
 const event=mapping.byId.get(issue.noteId);
 const level=issue.level==='info'||issue.code==='recording-tail'?'提示':issue.level==='warning'?'提醒':'建造受限';
 const message=issue.message;
 if(issue.code==='pack')return '全曲提示 · 需启用配套资源包';
 if(!event)return level+' · '+message;
 const time=(event.t/10).toFixed(1)+' 秒';
 const note=pitch(keyFor(event.midi));
 const reason=issue.code==='recording-tail'?message.split('。')[0]:message;
 const count=issue.count>1?'（共 '+issue.count+' 处）':'';
 return level+count+' · 第 '+(event.r+1)+' 轨 · '+time+' · '+note+'\n'+reason;
}
function bandLabel(b:TrackBand){
 const label=(m:number)=>pitch(keyFor(m),0);
 const notes=label(b.min)+(b.min===b.max?'':'–'+label(b.max));
 const material=b.slot<0?'未分配':base[b.slot]+(b.heads?' + 采样头颅':'');
 return material+' · '+voiceName(b.i)+' '+notes+'（'+b.count+' 音）';
}
export function baseDisplay(r:number){
 const bands=mapping.tracks[r];
 const slots=[...new Set(bands.map(b=>b.slot))].sort((a,b)=>a-b);
 const noAssignment=heard(r,state.p)?'无发声音符':'未参与试听';
 const heads=bands.some(b=>b.heads);
 const issues=issuesFor(r);
 const alert=issues.some(issue=>issue.level==='error');
 const detail=[bands.length?'全曲底座预估 · '+state.p.tracks[r].name:noAssignment+' · 无底座分配',
   ...bands.map(bandLabel),...issues.map(describe)].join('\n');
 const warning=issues.length?btn({'data-base-warning':''},ic(alert?'alert':'info',15),detail,alert?'base-warning':'base-warning base-info',false,false,
   '固定第 '+(r+1)+' 轨「'+state.p.tracks[r].name+'」的建造提示'):'';
 const info=`tabindex="0" data-tip="${esc(detail)}" aria-label="${esc(detail)}"`;
 const part=(slot:number)=>{
  const id=key(r,slot);
  return `<span class="base-slot${selected.has(id)?' base-selected':''}" data-base-key="${id}" data-base="${slot<0?'':baseId(slot)}">${slot<0?'!':cube(slot)}</span>`;
 };
 const single=slots.length===1&&slots[0]>=0;
 const blocks=slots.map(part).join('');
 const label=!slots.length?'无分配':single?esc(base[slots[0]]):slots.length===1?'未分配':'';
 const count=slots.filter(i=>i>=0).length;
 const suffix=heads&&count?ic('sampleHead',14):'';
 const more=count>1?'<span class="base-count">'+count+' 种</span>':'';
 const material=single?'':blocks+more;
 return {
  icon:single?`<span class="base-icon" data-tip="${esc(detail)}">${blocks}</span>`:'',
  details:`<small class="base-list" ${info}>${material}${label}${suffix}</small>`,
  warning,
  // One block stands for the track in the narrow rail. The rest is in its hint.
  compact:alert?warning:slots.some(s=>s>=0)?`<span class="base-icon" ${info}>${part(slots.find(s=>s>=0))}${count>1?'<small>'+count+'</small>':''}</span>`:warning
 };
}
export function bindBases(){
 last=-1;
 liveHint=[];
 lights=Array.from(document.querySelectorAll<HTMLElement>('#trackList [data-base-key]'),element=>({element,spans:ranges.get(element.dataset.baseKey)??[]}));
}
export function lightBases(){
 const tick=Math.floor(state.cursor);
 if(tick===last)return;
 last=tick;
 for(const {element,spans} of lights){
  let lo=0,hi=spans.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(spans[mid].end<=tick)lo=mid+1;else hi=mid;
  }
  element.classList.toggle('base-live',state.mode!=='ref'&&lo<spans.length&&spans[lo].start<=tick);
 }
 if(hint?.matches(':popover-open'))for(const line of liveHint){
   const source=document.querySelector(`#trackList [data-base-key="${line.dataset.key}"]`);
   line.classList.toggle('base-live',source?.classList.contains('base-live'));
 }
}
export function materialHint(bubble:HTMLElement,el:HTMLElement){
 liveHint=[];
 if(!el.matches('.base-list,.base-icon,[data-base-warning]'))return;
 const r=Number(el.closest<HTMLElement>('[data-r]').dataset.r);
 const bands=mapping.tracks[r];
 const warning=el.hasAttribute('data-base-warning');
 if(!bands?.length&&!warning)return;
 const container=document.createElement('div');
 container.className='material-hint';
 container.style.columnCount=String(Math.ceil(bands.length/Math.max(1,Math.floor((innerHeight-100)/28))));
 for(const b of bands){
  const row=document.createElement('div'), id=key(r,b.slot);
  const original=document.querySelector<HTMLElement>(`#trackList [data-base-key="${id}"]`);
  row.dataset.key=id;
  row.className='material-band';
  row.classList.toggle('base-selected',selected.has(id));
  row.classList.toggle('base-live',original?.classList.contains('base-live'));
  row.innerHTML=(b.slot<0?'!':cube(b.slot))+'<span>'+esc(bandLabel(b))+'</span>';
  container.append(row);
  liveHint.push(row);
 }
 hint=bubble;
 const list=document.createElement('div');
 list.className='material-detail';
 list.innerHTML='<b>'+esc(state.p.tracks[r].name)+'</b>';
 if(!warning)list.append(container);
 for(const issue of issuesFor(r)){
  const line=document.createElement('div');
  line.className='material-issue';
  const [title,...body]=describe(issue).split('\n');
  if(body.length){
   const origin=document.createElement('span');
   origin.className='material-origin';
   origin.textContent=title;
   line.append(origin,body.join('\n'));
  }else line.textContent=title;
  list.append(line);
 }
 if(warning){
  const help=document.createElement('small');
  help.textContent=el.ariaPressed==='true'?'已固定 · Esc 关闭':'点击图标固定';
  list.append(help);
 }
 bubble.replaceChildren(list);
}
