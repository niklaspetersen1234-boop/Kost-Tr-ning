/* Stregkode-dekoder til EAN-13, EAN-8 og UPC-A (UPC-A læses som EAN-13 med 0 foran).
   Bruger telefonens indbyggede BarcodeDetector, hvis den findes; ellers denne dekoder. */
(function(global){
  const L = ['3211','2221','2122','1411','1132','1231','1114','1312','1213','3112'].map(s=>s.split('').map(Number));
  const G = L.map(p=>p.slice().reverse());
  const PARITY = ['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'];

  function matchDigit(w, sets){
    const s = w[0]+w[1]+w[2]+w[3];
    const n = w.map(x=>x*7/s);
    let best=null, bestErr=9, second=9;
    for(const [tag,pats] of sets){
      for(let d=0; d<10; d++){
        const p = pats[d];
        const e = Math.abs(n[0]-p[0])+Math.abs(n[1]-p[1])+Math.abs(n[2]-p[2])+Math.abs(n[3]-p[3]);
        if(e<bestErr){ second=bestErr; bestErr=e; best=[d,tag]; } else if(e<second) second=e;
      }
    }
    if(bestErr>1.6) return null;
    return best;
  }
  const near = (x,m,lo=0.4,hi=1.9)=>x>=m*lo && x<=m*hi;

  function ean13Check(ds){ let s=0; for(let i=0;i<12;i++) s+=ds[i]*(i%2?3:1); return (10-s%10)%10===ds[12]; }
  function ean8Check(ds){ let s=0; for(let i=0;i<7;i++) s+=ds[i]*(i%2?1:3); return (10-s%10)%10===ds[7]; }

  // runs: bredder; i: indeks på første streg (mørk) i startguard
  function tryEAN13(runs,i){
    if(i+59>runs.length) return null;
    let T=0; for(let k=0;k<59;k++) T+=runs[i+k];
    const m=T/95;
    if(i>0 && runs[i-1]<m*3) return null;               // stille zone før
    for(const k of [0,1,2,27,28,29,30,31,56,57,58]) if(!near(runs[i+k],m)) return null;
    const ds=[], par=[];
    for(let k=0;k<6;k++){
      const r=matchDigit(runs.slice(i+3+4*k,i+7+4*k),[['L',L],['G',G]]); if(!r) return null;
      ds.push(r[0]); par.push(r[1]);
    }
    for(let k=0;k<6;k++){
      const r=matchDigit(runs.slice(i+32+4*k,i+36+4*k),[['R',L]]); if(!r) return null;
      ds.push(r[0]);
    }
    const first = PARITY.indexOf(par.join(''));
    if(first<0) return null;
    const all=[first].concat(ds);
    return ean13Check(all)? all.join('') : null;
  }
  function tryEAN8(runs,i){
    if(i+43>runs.length) return null;
    let T=0; for(let k=0;k<43;k++) T+=runs[i+k];
    const m=T/67;
    if(i>0 && runs[i-1]<m*3) return null;
    for(const k of [0,1,2,19,20,21,22,23,40,41,42]) if(!near(runs[i+k],m)) return null;
    const ds=[];
    for(let k=0;k<4;k++){ const r=matchDigit(runs.slice(i+3+4*k,i+7+4*k),[['L',L]]); if(!r) return null; ds.push(r[0]); }
    for(let k=0;k<4;k++){ const r=matchDigit(runs.slice(i+24+4*k,i+28+4*k),[['R',L]]); if(!r) return null; ds.push(r[0]); }
    return ean8Check(ds)? ds.join('') : null;
  }

  // Fra en linje lysværdier til runs (mørk/lys) med to forskellige tærskel-metoder
  function toRuns(line, mode){
    const n=line.length, bin=new Uint8Array(n);
    if(mode===0){
      let mn=255,mx=0; for(let x=0;x<n;x++){ if(line[x]<mn)mn=line[x]; if(line[x]>mx)mx=line[x]; }
      if(mx-mn<40) return null;
      const t=(mn+mx)/2; for(let x=0;x<n;x++) bin[x]=line[x]<t?1:0;
    } else {
      const W=Math.max(8,Math.round(n/40)); let s=0;
      const pre=new Float32Array(n+1); for(let x=0;x<n;x++){ s+=line[x]; pre[x+1]=s; }
      for(let x=0;x<n;x++){ const a=Math.max(0,x-W), b=Math.min(n,x+W+1); const mean=(pre[b]-pre[a])/(b-a); bin[x]=line[x]<mean-4?1:0; }
    }
    const runs=[], colors=[]; let c=bin[0], w=0;
    for(let x=0;x<n;x++){ if(bin[x]===c) w++; else { runs.push(w); colors.push(c); c=bin[x]; w=1; } }
    runs.push(w); colors.push(c);
    return {runs,colors};
  }
  function decodeRuns(runs,colors){
    for(let i=0;i<runs.length;i++){
      if(colors[i]!==1) continue;
      const a=tryEAN13(runs,i); if(a) return a;
      const b=tryEAN8(runs,i); if(b) return b;
    }
    return null;
  }
  function decodeLine(line){
    // let udglatning
    const n=line.length, sm=new Float32Array(n);
    for(let x=0;x<n;x++) sm[x]=(line[Math.max(0,x-1)]+2*line[x]+line[Math.min(n-1,x+1)])/4;
    for(const mode of [0,1]){
      const r=toRuns(sm,mode); if(!r) continue;
      let code=decodeRuns(r.runs,r.colors); if(code) return code;
      code=decodeRuns(r.runs.slice().reverse(), r.colors.slice().reverse()); if(code) return code; // på hovedet
    }
    return null;
  }
  // gray: Uint8Array w*h
  function decodeGray(gray,w,h){
    const votes={};
    const rows=[], cols=[];
    for(let f=0.2; f<=0.8001; f+=0.05){ rows.push(Math.round(h*f)); cols.push(Math.round(w*f)); }
    const line=new Float32Array(Math.max(w,h));
    for(const y of rows){
      const l=line.subarray(0,w);
      for(let x=0;x<w;x++){ let a=0,k=0; for(let dy=-3;dy<=3;dy++){ const yy=y+dy; if(yy>=0&&yy<h){ a+=gray[yy*w+x]; k++; } } l[x]=a/k; }
      const c=decodeLine(l); if(c){ votes[c]=(votes[c]||0)+1; if(votes[c]>=2) return c; }
    }
    for(const x of cols){
      const l=line.subarray(0,h);
      for(let y=0;y<h;y++){ let a=0,k=0; for(let dx=-3;dx<=3;dx++){ const xx=x+dx; if(xx>=0&&xx<w){ a+=gray[y*w+xx]; k++; } } l[y]=a/k; }
      const c=decodeLine(l); if(c){ votes[c]=(votes[c]||0)+1; if(votes[c]>=2) return c; }
    }
    const best=Object.entries(votes).sort((a,b)=>b[1]-a[1])[0];
    return best? best[0] : null;
  }
  function imageDataToGray(img){
    const d=img.data, g=new Uint8Array(img.width*img.height);
    for(let i=0,j=0;j<g.length;i+=4,j++) g[j]=(d[i]*77+d[i+1]*150+d[i+2]*29)>>8;
    return g;
  }

  /* ---------- ZXing (gennemprøvet scanner-bibliotek) hentes første gang, derefter fra cache ---------- */
  const ZX_URL = 'https://fastly.jsdelivr.net/npm/barcode-detector@3/dist/iife/ponyfill.min.js';
  let zxPromise = null;
  function loadZXing(){
    if(zxPromise) return zxPromise;
    zxPromise = new Promise((res)=>{
      if(global.BarcodeDetectionAPI) return res(global.BarcodeDetectionAPI.BarcodeDetector);
      const sc=document.createElement('script'); sc.src=ZX_URL; sc.async=true;
      sc.onload=()=>res(global.BarcodeDetectionAPI ? global.BarcodeDetectionAPI.BarcodeDetector : null);
      sc.onerror=()=>{ zxPromise=null; res(null); };
      document.head.appendChild(sc);
      setTimeout(()=>res(null),15000);
    });
    return zxPromise;
  }
  async function makeDetector(){
    const formats=['ean_13','ean_8','upc_a','upc_e'];
    // 1) Telefonens egen (findes ikke i Safari i dag, men måske senere)
    if('BarcodeDetector' in global){
      try{ const f=await global.BarcodeDetector.getSupportedFormats();
        if(f.includes('ean_13')) return {kind:'native', det:new global.BarcodeDetector({formats})}; }catch(e){}
    }
    // 2) ZXing
    try{ const BD = await loadZXing(); if(BD) return {kind:'zxing', det:new BD({formats})}; }catch(e){}
    // 3) Indbygget nød-dekoder
    return {kind:'simple', det:null};
  }

  /* ---------- kamera-scanner ---------- */
  async function startScanner(video, onCode, onInfo){
    const stream = await navigator.mediaDevices.getUserMedia({audio:false,
      video:{facingMode:{ideal:'environment'}, width:{ideal:1920}, height:{ideal:1080}}});
    video.srcObject = stream; video.setAttribute('playsinline',''); video.muted=true;
    await video.play();
    const track = stream.getVideoTracks()[0];
    const caps = (track.getCapabilities && track.getCapabilities()) || {};
    // Lidt zoom lader dig holde telefonen længere væk, så kameraet kan fokusere
    try{
      const adv={};
      if(caps.focusMode && caps.focusMode.includes('continuous')) adv.focusMode='continuous';
      if(caps.zoom && caps.zoom.max>=1.8) adv.zoom=Math.min(2, caps.zoom.max);
      if(Object.keys(adv).length) await track.applyConstraints({advanced:[adv]});
    }catch(e){}
    const ctl = {
      torch: !!caps.torch, torchOn:false,
      async toggleTorch(){ try{ this.torchOn=!this.torchOn; await track.applyConstraints({advanced:[{torch:this.torchOn}]}); }catch(e){} return this.torchOn; },
      zoomed: !!(caps.zoom && caps.zoom.max>=1.8),
      stop
    };
    const {kind, det} = await makeDetector();
    if(onInfo) onInfo(kind, ctl);
    const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d',{willReadFrequently:true});
    let stopped=false, last=null, lastCount=0;
    const tick=async()=>{
      if(stopped) return;
      if(video.readyState>=2 && video.videoWidth){
        try{
          // Skær midterområdet ud (der hvor rammen er) – hurtigere og mere præcist
          const vw=video.videoWidth, vh=video.videoHeight;
          const sw=Math.round(vw*0.9), sh=Math.round(vh*0.5), sx=Math.round((vw-sw)/2), sy=Math.round((vh-sh)/2);
          const scale=Math.min(1, 1280/sw);
          canvas.width=Math.round(sw*scale); canvas.height=Math.round(sh*scale);
          ctx.drawImage(video,sx,sy,sw,sh,0,0,canvas.width,canvas.height);
          let code=null;
          if(det){
            const r = await det.detect(canvas);
            if(r && r.length) code=r[0].rawValue;
          } else {
            const img=ctx.getImageData(0,0,canvas.width,canvas.height);
            code=decodeGray(imageDataToGray(img),canvas.width,canvas.height);
          }
          if(stopped) return;
          if(code){
            code=String(code).replace(/\D/g,'');
            if(code.length===12) code='0'+code;        // UPC-A -> EAN-13
            // Bibliotekerne tjekker kontrolciffer; den simple dekoder skal se koden to gange
            if(det || (code===last && ++lastCount>=1)){ stop(); onCode(code); return; }
            last=code; lastCount=0;
          }
        }catch(e){}
      }
      setTimeout(tick, det?60:90);
    };
    function stop(){ if(stopped) return; stopped=true; stream.getTracks().forEach(t=>t.stop()); video.srcObject=null; }
    tick();
    return ctl;
  }

  function validEAN(code){
    if(!/^\d+$/.test(code)) return false;
    const ds=code.split('').map(Number);
    if(ds.length===8) return ean8Check(ds);
    if(ds.length===12) return ean13Check([0].concat(ds));
    if(ds.length===13) return ean13Check(ds);
    return false;
  }

  global.Barcode = {decodeGray, decodeLine, startScanner, validEAN, imageDataToGray, loadZXing};
})(typeof window!=='undefined'?window:globalThis);
