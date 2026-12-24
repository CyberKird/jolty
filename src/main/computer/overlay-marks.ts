// The Skydive part of the screen overlay's page: a line for the user and a point, circle or arrow at a place. Drawn in the colours of
// the chosen theme, kept inside the display, gone after its time. The texts of a model only ever go in as text, never as markup.
export interface MarkLook {
  accent: string
  /** what is written on the accent */
  ink: string
  /** the thin edge around everything drawn in the accent, so it stands out on any window */
  edge: string
  round: number
  calm: boolean
}

export const MARK_LOOKS: Record<'volt' | 'glass' | 'frost', Omit<MarkLook, 'calm'>> = {
  volt: { accent: '#d4ff00', ink: '#0b0c0e', edge: 'rgba(6,7,9,.82)', round: 4 },
  glass: { accent: '#c4b5ff', ink: '#16132a', edge: 'rgba(22,18,44,.8)', round: 14 },
  frost: { accent: '#f0604d', ink: '#180b10', edge: 'rgba(255,255,255,.92)', round: 14 }
}

export const MARK_CSS = String.raw`
.m{position:fixed;inset:0;pointer-events:none;opacity:1;transition:opacity .28s ease}
.m.out{opacity:0}
.m svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible;filter:drop-shadow(0 1px 3px rgba(0,0,0,.4))}
.n{position:absolute;box-sizing:border-box;max-width:min(440px,calc(100vw - 32px));max-height:calc(100vh - 32px);overflow:hidden;padding:9px 16px 10px;background:var(--b);color:var(--i);font:600 16px/1.38 'Barlow','Segoe UI Variable Text','Segoe UI',system-ui,sans-serif;overflow-wrap:anywhere;box-shadow:0 8px 24px rgba(0,0,0,.34)}
`

export const MARK_JS = String.raw`
window.__mark=(o)=>{
const NS='http://www.w3.org/2000/svg',W=innerWidth,H=innerHeight,placed=typeof o.x==='number',m=document.createElement('div');
m.className='m';m.style.setProperty('--b',o.accent);m.style.setProperty('--i',o.ink);
const leave=(e)=>{e.classList.add('out');setTimeout(()=>e.remove(),o.calm?0:300)};
if(o.text)document.querySelectorAll('.m:not(.out) .n').forEach(n=>leave(n.parentNode));
const all=document.querySelectorAll('.m:not(.out)');if(all.length>5)leave(all[0]);
document.body.appendChild(m);
const draw=(tag,at,ms)=>{const e=document.createElementNS(NS,tag);for(const k in at)e.setAttribute(k,at[k]);svg.appendChild(e);if(ms&&!o.calm){const l=e.getTotalLength();e.animate([{strokeDasharray:l,strokeDashoffset:l},{strokeDasharray:l,strokeDashoffset:0}],{duration:ms,easing:'cubic-bezier(.22,1,.36,1)'})}return e};
let svg,rx=16,ry=16;
if(o.kind&&placed){svg=document.createElementNS(NS,'svg');m.appendChild(svg);
const pen=(stroke,width)=>({fill:'none',stroke,'stroke-width':width,'stroke-linecap':'round','stroke-linejoin':'round'}),pens=[pen(o.edge,7.5),pen(o.accent,4.5)];
if(o.kind==='circle'){rx=Math.max(24,(o.w||0)/2+12);ry=Math.max(24,(o.h||0)/2+12);for(const l of pens)draw('ellipse',{...l,cx:o.x,cy:o.y,rx,ry},420)}
else if(o.kind==='arrow'){const sx=o.x>W*.6?-1:1,sy=o.y>H*.6?-1:1,x=o.x+sx*6,y=o.y+sy*Math.max(6,(o.h||0)/2+4),fx=x+sx*84,fy=y+sy*62;for(const l of pens){draw('path',{...l,d:'M'+fx+' '+fy+' Q'+(x+sx*62)+' '+(y+sy*10)+' '+x+' '+y},380);draw('path',{...l,d:'M'+(x+sx*21)+' '+(y-sy*3)+' L'+x+' '+y+' L'+(x+sx*7)+' '+(y+sy*20)},420)}rx=88;ry=68+Math.max(0,(o.h||0)/2-2)}
else{for(const l of pens)draw('circle',{...l,cx:o.x,cy:o.y,r:16});draw('circle',{cx:o.x,cy:o.y,r:6,fill:o.accent});if(!o.calm){const r=draw('circle',{...pens[1],cx:o.x,cy:o.y,r:16});r.style.transformOrigin=o.x+'px '+o.y+'px';r.animate([{transform:'scale(1)',opacity:1},{transform:'scale(2)',opacity:0}],{duration:900,iterations:3,fill:'forwards',easing:'ease-out'})}}}
if(o.text){const n=document.createElement('div');n.className='n';n.style.borderRadius=o.round+'px';n.textContent=o.text;m.appendChild(n);
const b=n.getBoundingClientRect(),clamp=(v,hi)=>Math.max(16,Math.min(v,hi-16));let x,y;
if(placed){const right=o.kind==='arrow'?o.x>W*.6?-1:1:0;x=right?(right>0?o.x+rx+8:o.x-rx-8-b.width):o.x-b.width/2;y=o.y+ry+12+b.height>H-16||(o.kind==='arrow'&&o.y>H*.6)?o.y-ry-(right?b.height/2:12+b.height):o.y+ry+(right?-b.height/2:12)}
else{x=(W-b.width)/2;y=H*.78-b.height/2}
n.style.left=clamp(x,W-b.width)+'px';n.style.top=clamp(y,H-b.height)+'px';
if(!o.calm)n.animate([{opacity:0,transform:'translateY(6px)'},{opacity:1,transform:'none'}],{duration:200,easing:'cubic-bezier(.22,1,.36,1)'})}
setTimeout(()=>leave(m),o.ms)};
`
