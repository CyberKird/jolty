// The Skydive part of the screen overlay's page: a line for the user and a point, circle or arrow at a place. Drawn in the colours of
// the chosen theme, kept inside the display, gone after its time. The texts of a model only ever go in as text, never as markup.
export interface MarkLook {
  accent: string
  back: string
  ink: string
  round: number
  calm: boolean
}

export const MARK_LOOKS: Record<'volt' | 'glass' | 'frost', Omit<MarkLook, 'calm'>> = {
  volt: { accent: '#d4ff00', back: 'rgba(6,7,9,.94)', ink: '#f0f0f0', round: 4 },
  glass: { accent: '#c4b5ff', back: 'rgba(22,20,40,.94)', ink: '#f4f3fc', round: 14 },
  frost: { accent: '#f0604d', back: 'rgba(244,246,252,.97)', ink: '#1c1e2c', round: 14 }
}

export const MARK_CSS = String.raw`
[data-sky="1"] #s{display:none}
.m{position:fixed;inset:0;pointer-events:none;opacity:1;transition:opacity .28s ease}
.m.out{opacity:0}
.m svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible;filter:drop-shadow(0 1px 3px rgba(0,0,0,.55))}
.n{position:absolute;box-sizing:border-box;max-width:min(420px,calc(100vw - 32px));max-height:calc(100vh - 32px);overflow:hidden;padding:9px 14px;border:1px solid var(--a);background:var(--b);color:var(--i);font:600 15px/1.4 'Barlow','Segoe UI',system-ui,sans-serif;overflow-wrap:anywhere;box-shadow:0 10px 30px rgba(0,0,0,.4)}
`

export const MARK_JS = String.raw`
window.__sky=(on)=>{document.body.dataset.sky=on?'1':''};
window.__mark=(o)=>{
const NS='http://www.w3.org/2000/svg',W=innerWidth,H=innerHeight,placed=typeof o.x==='number',m=document.createElement('div');
m.className='m';m.style.setProperty('--a',o.accent);m.style.setProperty('--b',o.back);m.style.setProperty('--i',o.ink);
if(o.text)document.querySelectorAll('.n').forEach(n=>n.parentNode.remove());
const all=document.querySelectorAll('.m');if(all.length>5)all[0].remove();
document.body.appendChild(m);
const draw=(tag,at,ms)=>{const e=document.createElementNS(NS,tag);for(const k in at)e.setAttribute(k,at[k]);svg.appendChild(e);if(ms&&!o.calm){const l=e.getTotalLength();e.animate([{strokeDasharray:l,strokeDashoffset:l},{strokeDasharray:l,strokeDashoffset:0}],{duration:ms,easing:'cubic-bezier(.22,1,.36,1)'})}return e};
let svg,rx=16,ry=16;
if(o.kind&&placed){svg=document.createElementNS(NS,'svg');m.appendChild(svg);
const line={fill:'none',stroke:o.accent,'stroke-width':3.5,'stroke-linecap':'round','stroke-linejoin':'round'};
if(o.kind==='circle'){rx=Math.max(24,(o.w||0)/2+12);ry=Math.max(24,(o.h||0)/2+12);draw('ellipse',{...line,cx:o.x,cy:o.y,rx,ry},420)}
else if(o.kind==='arrow'){const sx=o.x>W*.6?-1:1,sy=o.y>H*.6?-1:1,x=o.x+sx*6,y=o.y+sy*6,fx=x+sx*84,fy=y+sy*62;draw('path',{...line,d:'M'+fx+' '+fy+' Q'+(x+sx*62)+' '+(y+sy*10)+' '+x+' '+y},380);draw('path',{...line,d:'M'+(x+sx*21)+' '+(y-sy*3)+' L'+x+' '+y+' L'+(x+sx*7)+' '+(y+sy*20)},420);rx=90;ry=68}
else{draw('circle',{cx:o.x,cy:o.y,r:6,fill:o.accent});const r=draw('circle',{...line,cx:o.x,cy:o.y,r:16});if(!o.calm){r.style.transformOrigin=o.x+'px '+o.y+'px';r.animate([{transform:'scale(.6)',opacity:1},{transform:'scale(1.5)',opacity:0}],{duration:1100,iterations:Math.ceil(o.ms/1100),easing:'ease-out'})}}}
if(o.text){const n=document.createElement('div');n.className='n';n.style.borderRadius=o.round+'px';n.textContent=o.text;m.appendChild(n);
const b=n.getBoundingClientRect(),clamp=(v,hi)=>Math.max(16,Math.min(v,hi-16));let x,y;
if(placed){const right=o.kind==='arrow'?o.x>W*.6?-1:1:0;x=right?(right>0?o.x+rx+8:o.x-rx-8-b.width):o.x-b.width/2;y=o.y+ry+12+b.height>H-16||(o.kind==='arrow'&&o.y>H*.6)?o.y-ry-12-b.height:o.y+ry+12}
else{x=(W-b.width)/2;y=H*.78-b.height/2}
n.style.left=clamp(x,W-b.width)+'px';n.style.top=clamp(y,H-b.height)+'px';
if(!o.calm)n.animate([{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'none'}],{duration:220,easing:'cubic-bezier(.22,1,.36,1)'})}
setTimeout(()=>{m.classList.add('out');setTimeout(()=>m.remove(),o.calm?0:300)},o.ms)};
`
