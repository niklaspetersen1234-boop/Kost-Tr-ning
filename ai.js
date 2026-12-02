/* AI via Google Gemini (gratis API-nøgle fra aistudio.google.com) + lokal parser til næringsdeklarationer */
(function(global){
  const API = 'https://generativelanguage.googleapis.com/v1beta';

  // Find en hurtig "flash"-model, som nøglen har adgang til, og husk den
  async function pickModel(key, avoid){
    const r = await fetch(`${API}/models?pageSize=200`, {headers:{'x-goog-api-key':key}});
    if(r.status===400 || r.status===401 || r.status===403) throw new Error('Nøglen blev afvist – tjek at den er kopieret korrekt.');
    if(!r.ok) throw new Error('Kunne ikke kontakte Gemini ('+r.status+').');
    const j = await r.json();
    const ver = n=>{ const m=n.match(/gemini-(\d+(?:\.\d+)?)/); return m?parseFloat(m[1]):0; };
    const ok = (j.models||[]).map(m=>m.name.replace(/^models\//,''))
      .filter(n=>/^gemini-/.test(n) && /flash/.test(n) && !/(image|tts|audio|live|embedding|exp|thinking)/.test(n))
      .filter(n=>!(avoid||[]).includes(n));
    // Foretræk "flash-lite" (størst gratis kvote), nyeste version, stabile før preview
    ok.sort((a,b)=>{
      const lite=(x)=>/lite/.test(x)?1:0, prev=(x)=>/preview/.test(x)?1:0;
      return (lite(b)-lite(a)) || (ver(b)-ver(a)) || (prev(a)-prev(b)) || a.length-b.length;
    });
    const latest = ok.find(n=>n==='gemini-flash-lite-latest') || ok.find(n=>n==='gemini-flash-latest');
    return latest || ok[0] || 'gemini-flash-latest';
  }

  async function generate(key, parts, schema, getModel, setModel){
    let model = await getModel();
    const tried = [];
    for(let attempt=0; attempt<3; attempt++){
      if(!model) model = await pickModel(key, tried);
      const r = await fetch(`${API}/models/${model}:generateContent`, {
        method:'POST', headers:{'Content-Type':'application/json','x-goog-api-key':key},
        body: JSON.stringify({contents:[{role:'user',parts}],
          generationConfig:{temperature:0, responseMimeType:'application/json', responseSchema:schema}})
      });
      if(r.ok){
        await setModel(model);
        const j = await r.json();
        const txt = (((j.candidates||[])[0]||{}).content||{}).parts?.map(p=>p.text||'').join('') || '';
        try { return JSON.parse(txt); } catch(e){ throw new Error('AI-svaret kunne ikke læses. Prøv igen.'); }
      }
      const errTxt = await r.text();
      if((r.status===400 || r.status===401 || r.status===403) && /API key|API_KEY|PERMISSION_DENIED/i.test(errTxt))
        throw new Error('Nøglen blev afvist – tjek den i Indstillinger.');
      if([400,404,429,500,503].includes(r.status)){ tried.push(model); model=null; await setModel(null); continue; }
      throw new Error('Gemini svarede med fejl '+r.status+'.');
    }
    throw new Error('Ingen ledig Gemini-model lige nu (dagens gratis kvote kan være brugt). Prøv igen senere.');
  }

  // Gør et billede mindre (hurtigere og sparer kvote)
  function imageToJpegB64(file, maxSide=1600){
    return new Promise((res,rej)=>{
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = ()=>{
        const s = Math.min(1, maxSide/Math.max(img.naturalWidth,img.naturalHeight));
        const c = document.createElement('canvas'); c.width=Math.round(img.naturalWidth*s); c.height=Math.round(img.naturalHeight*s);
        c.getContext('2d').drawImage(img,0,0,c.width,c.height);
        URL.revokeObjectURL(url);
        res(c.toDataURL('image/jpeg',0.85).split(',')[1]);
      };
      img.onerror = ()=>{ URL.revokeObjectURL(url); rej(new Error('Billedet kunne ikke åbnes.')); };
      img.src = url;
    });
  }

  const LABEL_SCHEMA = {type:'OBJECT', properties:{
    found:{type:'BOOLEAN', description:'true hvis billedet viser en næringsdeklaration'},
    name:{type:'STRING', description:'Produktnavn hvis det kan ses, ellers tom'},
    brand:{type:'STRING'},
    kcal:{type:'NUMBER', description:'kcal pr. 100 g/ml'},
    protein:{type:'NUMBER'}, carbs:{type:'NUMBER'}, fat:{type:'NUMBER'},
    portion_g:{type:'NUMBER', description:'Portionsstørrelse i gram/ml hvis angivet, ellers 0'},
    portion_name:{type:'STRING', description:'fx "1 bar", "1 skive", ellers tom'}
  }, required:['found','kcal','protein','carbs','fat']};

  const LABEL_PROMPT = `Du aflæser en næringsdeklaration fra et madprodukt (oftest dansk/nordisk).
Returnér værdierne PR. 100 g (eller 100 ml) – brug kolonnen "pr. 100 g", ikke "pr. portion".
- kcal: energi i kcal. Står der kun kJ, så omregn: kcal = kJ / 4,184.
- protein, carbs (kulhydrat i alt – ikke "heraf sukkerarter"), fat (fedt i alt – ikke "heraf mættede fedtsyrer"). I gram.
- Hvis kun pr. portion er angivet, regn om til pr. 100 g ud fra portionsstørrelsen.
- portion_g/portion_name: hvis en portionsstørrelse står på pakken.
- Hvis du ikke kan se en næringsdeklaration, sæt found=false og tallene til 0.
Gæt aldrig tal, du ikke kan læse.`;

  async function readLabel(key, file, getModel, setModel){
    const b64 = await imageToJpegB64(file);
    const r = await generate(key, [{text:LABEL_PROMPT},{inline_data:{mime_type:'image/jpeg',data:b64}}], LABEL_SCHEMA, getModel, setModel);
    if(!r.found) throw new Error('Kunne ikke finde en næringsdeklaration på billedet. Prøv et skarpere billede tættere på tabellen.');
    return r;
  }

  async function readBarcodeDigits(key, file, getModel, setModel){
    const b64 = await imageToJpegB64(file, 1600);
    const r = await generate(key, [{text:'Billedet viser en stregkode (EAN-13, EAN-8 eller UPC) på en vare. Aflæs cifrene, der står trykt under stregerne, præcist. Returnér kun cifrene. Kan du ikke læse dem sikkert, så returnér en tom streng.'},
      {inline_data:{mime_type:'image/jpeg',data:b64}}],
      {type:'OBJECT',properties:{digits:{type:'STRING'}},required:['digits']}, getModel, setModel);
    return String(r.digits||'').replace(/\D/g,'');
  }
  const MEAL_SCHEMA = {type:'OBJECT', properties:{
    items:{type:'ARRAY', items:{type:'OBJECT', properties:{
      name:{type:'STRING', description:'Kort dansk navn, fx "Rugbrød" eller "Lasagne"'},
      search_term:{type:'STRING', description:'1-2 danske ord til opslag i fødevaredatabase, fx "rugbrød", "æg kogt", "kyllingebryst"'},
      kind:{type:'STRING', enum:['ingredient','dish'], description:'ingredient = enkel råvare/vare; dish = sammensat ret'},
      grams:{type:'NUMBER'}, kcal:{type:'NUMBER'}, protein:{type:'NUMBER'}, carbs:{type:'NUMBER'}, fat:{type:'NUMBER'}
    }, required:['name','search_term','kind','grams','kcal','protein','carbs','fat']}},
    note:{type:'STRING', description:'Kort bemærkning om usikkerhed, maks én sætning, på dansk'}
  }, required:['items']};
  const MEAL_PROMPT = `Du er ernæringsekspert og estimerer et måltid ud fra brugerens beskrivelse og/eller billeder.
Del måltidet op i de enkelte dele (fx "2 æg, 1 skive rugbrød med smør" → æg, rugbrød, smør).
For hver del: realistisk mængde i gram og kcal, protein, kulhydrat og fedt FOR DEN MÆNGDE (ikke pr. 100 g).
- Brug mængder brugeren skriver (stk, skiver, dl, gram). Står der intet, så brug en typisk dansk portion.
- Ved billeder: vurder portionsstørrelsen ud fra tallerken/bestik.
- Sammensatte retter man ikke kan se indholdet af (fx lasagne, pizza, burger) må være én del med kind="dish".
- Medtag olie/smør/dressing, hvis det tydeligt indgår.
Værdier i gram/kcal som tal. Svar på dansk.`;
  async function estimateMeal(key, text, files, getModel, setModel){
    const parts=[{text: MEAL_PROMPT + (text? '\n\nBrugerens beskrivelse: '+text : '\n\n(Ingen beskrivelse – brug billedet.)')}];
    for(const f of (files||[]).slice(0,3)) parts.push({inline_data:{mime_type:'image/jpeg', data: await imageToJpegB64(f,1280)}});
    const r = await generate(key, parts, MEAL_SCHEMA, getModel, setModel);
    return {items:(r.items||[]).filter(i=>i && i.grams>0), note:r.note||''};
  }
  async function testKey(key){ return pickModel(key); }

  /* ---------- Lokal parser til tekst kopieret fra pakken (iPhone "Live Text") ---------- */
  function parseLabelText(txt){
    const t = ' '+txt.replace(/\r/g,'').replace(/(\d),(\d)/g,'$1.$2').toLowerCase()+' ';
    const firstNum = (re)=>{ const m = t.match(re); return m? parseFloat(m[1]) : null; };
    let kcal = firstNum(/(\d+(?:\.\d+)?)\s*kcal/);
    if(kcal==null){ const kj = firstNum(/(\d+(?:\.\d+)?)\s*kj/); if(kj!=null) kcal = kj/4.184; }
    // "Fedt 12 g" men ikke "heraf mættede fedtsyrer 3 g"
    const fat = firstNum(/(?:^|[^a-zæøå])(?:fedt|fat|fett)(?![a-zæøå]*syre)[^0-9\n]{0,25}?(\d+(?:\.\d+)?)/);
    const carbs = firstNum(/(?:kulhydrat(?:er)?|carbohydrate?s?|karbohydrat(?:er)?|kolhydrat(?:er)?)[^0-9\n]{0,25}?(\d+(?:\.\d+)?)/);
    const protein = firstNum(/(?:protein)[^0-9\n]{0,25}?(\d+(?:\.\d+)?)/);
    return {kcal, fat, carbs, protein};
  }

  global.AI = {readLabel, readBarcodeDigits, estimateMeal, testKey, parseLabelText, generate, imageToJpegB64};
})(typeof window!=='undefined'?window:globalThis);
