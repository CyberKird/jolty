// The page of the screen overlay (overlay.ts): Jolty's pointer, its way to a target, presses, drags, scrolling, the control it is
// about to use. It is told the very plan the helper plays, so what is drawn happens at the moment it really happens and nobody has to
// ask where the pointer is. Nothing moves, and nothing is painted, while the model thinks. Lines and marks of a model: overlay-marks.ts.
import { POINTER } from '@shared/skydive'
import { MARK_CSS, MARK_JS } from './overlay-marks'

/** One step of work as the page plays it: display pixels, milliseconds from the start. */
export interface Scene {
  /** the way of the pointer */
  path: [t: number, x: number, y: number][]
  press: [t: number, x: number, y: number][]
  /** where something was picked up and let go */
  drag?: { t0: number; t1: number; x0: number; y0: number; x1: number; y1: number }
  wheel?: { t: number; x: number; y: number; dx: number; dy: number }
  /** the control or field it is for */
  aim?: { x: number; y: number; w: number; h: number }
  end: number
}

export const PAGE =
  String.raw`<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;height:100%;overflow:hidden;background:transparent}
#c{position:fixed;left:-4.2px;top:-2.8px;width:0;height:0;opacity:0;transition:opacity .22s ease;will-change:transform}
#c svg{display:block;width:39px;height:62px;overflow:visible;transform-origin:4.2px 2.8px;filter:drop-shadow(0 3px 5px rgba(0,0,0,.42))}
.p{position:fixed;inset:0;pointer-events:none}
.p svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.b{position:absolute;box-sizing:border-box;border:2px solid var(--a);border-radius:var(--r);box-shadow:0 0 0 1px var(--e),inset 0 0 0 1px var(--e);opacity:0}
.b i{position:absolute;inset:0;border-radius:inherit;background:var(--a);opacity:0}
.k{position:absolute;width:44px;height:44px;margin:-22px;box-sizing:border-box;border-radius:50%;border:2.5px solid var(--a);box-shadow:0 0 0 1px var(--e),inset 0 0 0 1px var(--e);opacity:0}
.d{position:absolute;width:26px;height:26px;margin:-13px;border-radius:50%;background:var(--a);opacity:0}
#w{position:fixed;box-sizing:border-box;border:2px solid var(--a);border-radius:10px;opacity:0;box-shadow:0 0 0 1px var(--e)}
` +
  MARK_CSS +
  String.raw`</style><div id="w"></div><div id="c"><svg viewBox="0 0 28 44"><path d="` +
  POINTER +
  String.raw`" stroke-linejoin="round" stroke-width="3.4" stroke="var(--e)" fill="var(--e)"/><path d="` +
  POINTER +
  String.raw`" stroke-linejoin="round" stroke-width=".6" stroke="var(--a)" fill="var(--a)"/></svg></div>
<script>
const c=document.getElementById('c'),arrow=c.firstChild,w=document.getElementById('w'),NS='http://www.w3.org/2000/svg',OUT='cubic-bezier(.22,1,.36,1)';
let calm=false;
window.__look=(o)=>{const s=document.documentElement.style;s.setProperty('--a',o.accent);s.setProperty('--e',o.edge);s.setProperty('--r',Math.min(8,o.round)+'px');calm=o.calm};
/* where the pointer is drawn at this moment, also in the middle of a move */
const now=()=>{const m=new DOMMatrixReadOnly(getComputedStyle(c).transform);return[m.m41,m.m42]};
let was;
window.__off=()=>{c.style.opacity=0;w.getAnimations().forEach(a=>a.cancel());document.querySelectorAll('.p').forEach(e=>{e.animate([{opacity:1},{opacity:0}],{duration:160,fill:'forwards'}).onfinish=()=>e.remove()})};
/* the window it works in now: the outline goes over from the window before, stays a moment and is gone */
window.__frame=(x,y,fw,fh)=>{const to={left:x+'px',top:y+'px',width:fw+'px',height:fh+'px'},s=getComputedStyle(w),from=was?(w.getAnimations().length?{left:s.left,top:s.top,width:s.width,height:s.height,opacity:s.opacity}:{...was,opacity:0}):{...to,opacity:0};
was=to;w.getAnimations().forEach(a=>a.cancel());Object.assign(w.style,to);
w.animate(calm?[{opacity:.9},{opacity:.9,offset:.7},{opacity:0}]:[{...from,easing:OUT},{...to,opacity:.9,offset:.3},{...to,opacity:.9,offset:.62},{...to,opacity:0}],{duration:1250})};
window.__play=(p)=>{
/* what the step before drew ends in its own time, only its frame makes room: steps that follow each other quickly flow into one another */
document.querySelectorAll('.p .b').forEach(e=>e.animate([{opacity:getComputedStyle(e).opacity},{opacity:0}],{duration:160,fill:'forwards'}));
const drawn=now(),seen=c.style.opacity==='1';
const box=document.createElement('div');box.className='p';document.body.appendChild(box);
const add=(cls,x,y)=>{const e=document.createElement('div');e.className=cls;e.style.left=x+'px';e.style.top=y+'px';box.appendChild(e);return e};
const run=(e,frames,duration,delay)=>e.animate(frames,{duration,delay:Math.max(0,delay||0),easing:'ease-out'});
const n=p.path.length,first=p.path[0],last=p.path[n-1];let svg;
const line=(d,width,colour,cap)=>{if(!svg){svg=document.createElementNS(NS,'svg');box.appendChild(svg)}const e=document.createElementNS(NS,'path');e.setAttribute('d',d);e.setAttribute('fill','none');e.setAttribute('stroke',colour||'var(--a)');e.setAttribute('stroke-width',width);e.setAttribute('stroke-linecap',cap||'round');e.setAttribute('stroke-linejoin','round');svg.appendChild(e);return e};
/* a level that jumps is drawn arriving a moment later: the press itself does not wait for it */
const jump=n>1&&last[0]<40,trip=jump?150:n>1?last[0]:0;
const at=(q)=>'translate('+q[1]+'px,'+q[2]+'px)';
if(n){c.style.transform=at(last);c.style.opacity=1;
c.getAnimations().forEach(a=>{if(!a.transitionProperty)a.cancel()});
if(n>1&&!calm){
/* it goes on from where it is drawn, which may still be on the way to the last place, and joins the real way little by little */
const ox=seen?drawn[0]-first[1]:0,oy=seen?drawn[1]-first[2]:0,off=(q,k)=>[0,q[1]+ox*(1-k),q[2]+oy*(1-k)];
const frames=jump?[off(first,0),last].map((q,i)=>({transform:at(q),offset:i,easing:'cubic-bezier(.35,0,.15,1)'})):p.path.map((q,i)=>{const k=i===n-1?1:Math.min(1,Math.max(0,q[0]/trip));return{transform:at(off(q,k)),offset:k}});
c.animate(frames,{duration:Math.max(1,trip)});
/* the trail: a stroke of light that thins out behind the pointer */
const far=Math.hypot(last[1]-first[1],last[2]-first[2]);
if(far>70){const N=jump?14:Math.min(18,n-1),pick=(k)=>{if(jump){const s=k/N;return[trip*s*.8,first[1]+(last[1]-first[1])*s,first[2]+(last[2]-first[2])*s]}return p.path[Math.round(k*(n-1)/N)]};
for(let i=1;i<=N;i++){const a=pick(i-1),b=pick(i),t=b[0],k=i/N;if((a[1]===b[1]&&a[2]===b[2])||(p.drag&&t>p.drag.t0))continue;const e=line('M'+a[1]+' '+a[2]+'L'+b[1]+' '+b[2],(1+4.5*k).toFixed(1),'','butt');e.style.opacity=0;run(e,[{opacity:.2+.7*k},{opacity:0}],180+160*k,t)}}}}
if(p.aim){const b=add('b',p.aim.x,p.aim.y),f=document.createElement('i');b.appendChild(f);b.style.width=p.aim.w+'px';b.style.height=p.aim.h+'px';
const stay=Math.max(p.end,trip)+(p.press.length?160:260),total=stay+240;
b.animate([{opacity:0,transform:calm?'none':'scale('+(1+22/Math.max(60,p.aim.w))+','+(1+18/Math.max(34,p.aim.h))+')',easing:OUT},{opacity:1,transform:'none',offset:Math.min(.6,150/total)},{opacity:1,transform:'none',offset:stay/total},{opacity:0,transform:'none'}],{duration:total});
if(p.press.length)run(f,[{opacity:.34},{opacity:0}],320,Math.max(p.press[0][0],trip));}
p.press.forEach((q,i)=>{const t=Math.max(q[0],trip)+(jump?i*70:0);
if(!calm)arrow.animate([{transform:'scale(1)'},{transform:'scale(.8) rotate(-4deg)',offset:.28},{transform:'scale(1)'}],{duration:240,delay:t,easing:'ease-out'});
if(!p.drag){run(add('k',q[1],q[2]),calm?[{opacity:1},{opacity:0}]:[{opacity:0,transform:'scale(.28)'},{opacity:1,transform:'scale(.5)',offset:.2},{opacity:0,transform:'scale(1)'}],420,t);run(add('d',q[1],q[2]),calm?[{opacity:.4},{opacity:0}]:[{opacity:.55,transform:'scale(.35)'},{opacity:0,transform:'scale(1)'}],260,t)}});
if(p.drag){const g=p.drag,ms=Math.max(60,g.t1-g.t0),end=ms+520,d='M'+g.x0+' '+g.y0+p.path.filter(q=>q[0]>g.t0&&q[0]<=g.t1).map(q=>'L'+q[1]+' '+q[2]).join('');let len=1;
for(const [width,colour,o] of [[7,'var(--e)',.55],[4,'var(--a)',.95]]){const e=line(d,width,colour);len=Math.max(1,Math.ceil(e.getTotalLength()));e.setAttribute('stroke-dasharray',len+' '+len);e.style.opacity=0;const way=calm?[]:p.path.filter(q=>q[0]>g.t0&&q[0]<g.t1).map(q=>({t:q[0]-g.t0,x:q[1],y:q[2]}));let gone=0,px=g.x0,py=g.y0;const mid=way.map(q=>{gone+=Math.hypot(q.x-px,q.y-py);px=q.x;py=q.y;return{strokeDashoffset:Math.max(0,len-gone),opacity:o,offset:q.t/end}});e.animate([{strokeDashoffset:calm?0:len,opacity:o},...mid,{strokeDashoffset:0,opacity:o,offset:ms/end},{strokeDashoffset:0,opacity:0}],{duration:end,delay:g.t0})}
run(add('d',g.x0,g.y0),[{opacity:.9,transform:'scale(.55)'},{opacity:.9,transform:'scale(.55)',offset:ms/end},{opacity:0,transform:'scale(.55)'}],end,g.t0);run(add('k',g.x1,g.y1),[{opacity:1,transform:'scale(.4)'},{opacity:0,transform:'scale(1)'}],420,g.t1)}
if(p.wheel){const q=p.wheel;for(let i=0;i<3;i++){const a=q.dx?q.dx:q.dy,x=q.x+(q.dx?a*(34+i*13):0),y=q.y+(q.dy?a*(34+i*13):0)+(q.dy>0?22:0),d=q.dx?'M'+(x-a*5)+' '+(y-9)+'l'+a*9+' 9l'+-a*9+' 9':'M'+(x-9)+' '+(y-a*5)+'l9 '+a*9+'l9 '+-a*9;for(const [width,colour] of [[7,'var(--e)'],[3.5,'var(--a)']]){const e=line(d,width,colour);e.style.opacity=0;run(e,[{opacity:0},{opacity:1,offset:.3},{opacity:0}],380,q.t+i*80)}}}
setTimeout(()=>box.remove(),Math.max(p.end,trip)+900)};
` +
  MARK_JS +
  String.raw`</script>`
