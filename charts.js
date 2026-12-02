/* Små SVG-grafer uden biblioteker: linjegraf (med evt. mål-linje) og søjler. Tryk/træk for værdier. */
(function(global){
  const W=360, H=190, PL=40, PR=12, PT=14, PB=26;
  const fmtNum = (v,d=0)=> (Math.round(v*Math.pow(10,d))/Math.pow(10,d)).toLocaleString('da-DK');
  const fmtDate = ms => new Date(ms).toLocaleDateString('da-DK',{day:'numeric',month:'short'});
  function niceTicks(min,max,n=4){
    if(min===max){ min-=1; max+=1; }
    const span=max-min, step0=span/n, mag=Math.pow(10,Math.floor(Math.log10(step0)));
    const step=[1,2,2.5,5,10].map(m=>m*mag).find(s=>s>=step0) || 10*mag;
    const lo=Math.floor(min/step)*step, hi=Math.ceil(max/step)*step, t=[];
    for(let v=lo; v<=hi+1e-9; v+=step) t.push(+v.toFixed(6));
    return t;
  }
  const esc = s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

  // opts: {points:[{x,y}], goal:[{x,y}]?, color, unit, decimals, zeroBase, empty}
  function line(el, o){
    const pts=(o.points||[]).filter(p=>p.y!=null&&isFinite(p.y)).sort((a,b)=>a.x-b.x);
    if(!pts.length){ el.innerHTML=`<div class="chart-empty">${esc(o.empty||'Ingen data endnu')}</div>`; return; }
    const goal=(o.goal||[]).filter(p=>p.y!=null).sort((a,b)=>a.x-b.x);
    const ys=pts.map(p=>p.y).concat(goal.map(p=>p.y));
    let ymin=Math.min(...ys), ymax=Math.max(...ys);
    if(o.zeroBase) ymin=0;
    const pad=(ymax-ymin)*0.08||1; if(!o.zeroBase) ymin-=pad; ymax+=pad;
    const ticks=niceTicks(ymin,ymax); ymin=ticks[0]; ymax=ticks[ticks.length-1];
    let xmin=pts[0].x, xmax=pts[pts.length-1].x; if(goal.length){ xmin=Math.min(xmin,goal[0].x); xmax=Math.max(xmax,goal[goal.length-1].x); }
    if(xmin===xmax){ xmin-=864e5; xmax+=864e5; }
    const X=x=>PL+(x-xmin)/(xmax-xmin)*(W-PL-PR), Y=y=>PT+(1-(y-ymin)/(ymax-ymin))*(H-PT-PB);
    const path=a=>a.map((p,i)=>(i?'L':'M')+X(p.x).toFixed(1)+' '+Y(p.y).toFixed(1)).join(' ');
    const d=o.decimals||0, col=o.color||'var(--accent)';
    const grid=ticks.map(t=>`<line x1="${PL}" x2="${W-PR}" y1="${Y(t)}" y2="${Y(t)}" class="cg"/><text x="${PL-6}" y="${Y(t)+4}" class="ct" text-anchor="end">${fmtNum(t,ticks[1]-ticks[0]<1?1:0)}</text>`).join('');
    const xl=[xmin,(xmin+xmax)/2,xmax].map((x,i)=>`<text x="${X(x)}" y="${H-8}" class="ct" text-anchor="${['start','middle','end'][i]}">${fmtDate(x)}</text>`).join('');
    const dots = pts.length<=40 ? pts.map(p=>`<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="3" fill="${col}" stroke="var(--card)" stroke-width="2"/>`).join('') : '';
    el.innerHTML=`<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.label||'Graf')}">
      ${grid}${xl}
      ${goal.length?`<path d="${path(goal)}" fill="none" stroke="var(--muted)" stroke-width="1.5" stroke-dasharray="4 4"/>`:''}
      <path d="${path(pts)}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      ${dots}
      <line class="cx" y1="${PT}" y2="${H-PB}" x1="-10" x2="-10"/><circle class="cdot" r="5" cx="-10" cy="-10" fill="${col}" stroke="var(--card)" stroke-width="2"/>
      <rect x="${PL}" y="0" width="${W-PL-PR}" height="${H}" fill="transparent" class="hit"/>
    </svg><div class="tip" hidden></div></div>`;
    const svg=el.querySelector('svg'), tip=el.querySelector('.tip'), cx=el.querySelector('.cx'), cd=el.querySelector('.cdot');
    const show=ev=>{
      const r=svg.getBoundingClientRect(), sx=(ev.clientX-r.left)/r.width*W;
      let best=pts[0]; for(const p of pts) if(Math.abs(X(p.x)-sx)<Math.abs(X(best.x)-sx)) best=p;
      const gx = goal.length? goal.reduce((a,g)=>Math.abs(g.x-best.x)<Math.abs(a.x-best.x)?g:a, goal[0]) : null;
      cx.setAttribute('x1',X(best.x)); cx.setAttribute('x2',X(best.x)); cd.setAttribute('cx',X(best.x)); cd.setAttribute('cy',Y(best.y));
      tip.hidden=false;
      tip.innerHTML=`<b>${fmtNum(best.y,d)} ${esc(o.unit||'')}</b><span>${fmtDate(best.x)}${gx&&gx.x===best.x?` · mål ${fmtNum(gx.y,0)}`:''}</span>`;
      const left=Math.min(Math.max(X(best.x)/W*r.width-50,0),r.width-110); tip.style.left=left+'px';
    };
    const hide=()=>{ tip.hidden=true; cx.setAttribute('x1',-10); cx.setAttribute('x2',-10); cd.setAttribute('cx',-10); };
    svg.addEventListener('pointerdown',show); svg.addEventListener('pointermove',e=>{ if(e.pointerType!=='mouse'||e.buttons||!tip.hidden) show(e); });
    svg.addEventListener('pointerleave',hide);
  }

  // Ugesøjler: bars:[{label, value, goal, date}]
  function weekBars(el, bars, onTap){
    const max=Math.max(1,...bars.map(b=>Math.max(b.value||0,b.goal||0)))*1.08;
    const ticks=niceTicks(0,max,3), top=ticks[ticks.length-1];
    const n=bars.length, slot=(W-PL-PR)/n, bw=Math.min(30,slot*0.6);
    const Y=v=>PT+(1-v/top)*(H-PT-PB);
    const grid=ticks.map(t=>`<line x1="${PL}" x2="${W-PR}" y1="${Y(t)}" y2="${Y(t)}" class="cg"/><text x="${PL-6}" y="${Y(t)+4}" class="ct" text-anchor="end">${fmtNum(t)}</text>`).join('');
    const marks=bars.map((b,i)=>{
      const cx=PL+slot*i+slot/2, x=cx-bw/2, v=b.value||0, over=b.goal&&v>b.goal*1.03;
      const h=Math.max(0,Y(0)-Y(v)), r=Math.min(4,h/2);
      const bar = v>0 ? `<path d="M${x} ${Y(0)} V${Y(v)+r} q0 -${r} ${r} -${r} H${x+bw-r} q${r} 0 ${r} ${r} V${Y(0)} Z" fill="${over?'var(--over)':'var(--accent)'}" opacity="${b.future?0.35:1}"/>` : '';
      const g = b.goal? `<line x1="${x-4}" x2="${x+bw+4}" y1="${Y(b.goal)}" y2="${Y(b.goal)}" stroke="var(--text)" stroke-width="2" stroke-linecap="round" opacity=".55"/>` : '';
      return `${bar}${g}<text x="${cx}" y="${H-8}" class="ct${b.today?' today':''}" text-anchor="middle">${esc(b.label)}</text>
        <rect x="${PL+slot*i}" y="0" width="${slot}" height="${H}" fill="transparent" data-bar="${i}"/>`;
    }).join('');
    el.innerHTML=`<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Kalorier pr. dag denne uge">${grid}${marks}</svg><div class="tip" hidden></div></div>`;
    const tip=el.querySelector('.tip'), svg=el.querySelector('svg');
    svg.querySelectorAll('[data-bar]').forEach(r=>r.addEventListener('click',()=>{
      const i=+r.dataset.bar, b=bars[i], rr=svg.getBoundingClientRect();
      tip.hidden=false;
      tip.innerHTML=`<b>${fmtNum(b.value||0)} kcal</b><span>${esc(b.full||b.label)} · mål ${fmtNum(b.goal||0)}</span>${onTap?'<a class="tiplink">Åbn dag ›</a>':''}`;
      tip.style.left=Math.min(Math.max((PL+slot*i+slot/2)/W*rr.width-60,0),rr.width-130)+'px';
      const a=tip.querySelector('.tiplink'); if(a) a.onclick=()=>onTap(b);
    }));
  }
  global.Charts = {line, weekBars};
})(window);
