/* Le Mixé : code partagé entre le téléphone (mixe.html) et l'écran TV (mixe-tv.html).
   Tables :
   - mix_sessions : code, status ('lobby' équipes | 'players' vérif des joueurs | 'playing' | 'done'), host_team (équipe qui règle le programme),
     program {games:[clés des jeux cochés], total:nombre de manches} : le jeu répartit les manches et les mélange, chaque manche dure ROUND_SECONDS, steps [{kind, item}] (tirés au lancement),
     step (manche en cours), phase ('intro' : nom du jeu + règle, « Commencer » | 'question' : la question seule, « Lancer le chrono » | 'play' | 'reveal'), ends_at (fin du chrono), result (réponses, gagnants)
   - mix_teams : session_id, name, members [noms], ready (joueurs validés), score
   - mix_answers : session_id, team_id, step, answer (unique par équipe et par manche)
   - mix_items : contenus des mini-jeux propres au Mixé (kind, data)
   Les jeux qui existent déjà ailleurs (juste prix, baromètre) lisent directement leurs questions (jp_items). */
const db=supabase.createClient('https://tsneytqibltnjarajcll.supabase.co','sb_publishable_yxIJa12tOnd1UqEkdo7p_Q_7SwjwZH1');
const ROUND_SECONDS=60;
function esc(s){return String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
function teamColor(i){return 'var(--team-'+(i%6+1)+')';}
function shuffle(a){for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}
function fmtNum(n){return Number(n).toLocaleString('fr-FR');}

/* ── Mini-jeux ──
   type 'closest' : chaque équipe donne un nombre, la plus proche gagne (égalité : toutes gagnent). */
const MIXED_SOUNDS=5, RACE_GRACE=5000, END_GRACE=2000;
const GAMES={
  prix:{name:'Le juste prix',type:'closest',rule:'Donnez le prix. L\'équipe la plus proche gagne la manche.',
    async load(){const {data}=await db.from('jp_items').select('id,question,price,storage_path,image_url').or('storage_path.is.null,storage_path.neq.%');
      return (data||[]).filter(r=>r.price!=null).map(r=>({id:r.id,q:r.question,answer:Number(r.price),unit:r.storage_path||'',image:r.image_url||null}));}},
  baro:{name:'Le baromètre',type:'closest',rule:'Donnez le pourcentage. L\'équipe la plus proche gagne la manche.',
    async load(){const {data}=await db.from('jp_items').select('id,question,price,image_url').eq('storage_path','%');
      return (data||[]).filter(r=>r.price!=null).map(r=>({id:r.id,q:r.question,answer:Number(r.price),unit:'%',image:r.image_url||null,max:100}));}},
  /* type 'pick' : plusieurs propositions, une seule bonne (ici : la fausse parmi 4 affirmations).
     Chaque équipe qui trouve marque 1 point. Contenu : mix_items kind 'vraifaux',
     data {theme, statements:[4], answer:index (ou false:index), prompt:'laquelle est vraie ?' (par défaut « laquelle est fausse ? »)}. */
  vraifaux:{name:'Vrai ou faux',type:'pick',rule:'4 propositions, une seule est la bonne réponse à la question. Trouvez-la : chaque équipe qui la trouve marque 1 point.',
    async load(){const {data}=await db.from('mix_items').select('id,data').eq('kind','vraifaux');
      return (data||[]).filter(r=>r.data&&Array.isArray(r.data.statements)&&r.data.statements.length>=2).map(r=>{
        const d=r.data,order=shuffle(d.statements.map((_,i)=>i));
        const pr=d.prompt||'laquelle est fausse ?',good=d.answer!=null?d.answer:d.false;
        return {id:r.id,q:d.theme?d.theme+' : '+pr:pr.charAt(0).toUpperCase()+pr.slice(1),choices:order.map(i=>d.statements[i]),answer:order.indexOf(good)};});}},
  /* Avant ou après : une question, deux réponses dont les mots changent selon la question (avant / après, vrai / faux, plus / moins…).
     Même fonctionnement que Vrai ou faux. Contenu : mix_items kind 'duo', data {q, options:[2] (par défaut Avant, Après), answer:index}. */
  duo:{name:'Avant ou après',type:'pick',rule:'Une question, deux réponses possibles. Choisissez la bonne : chaque équipe qui la trouve marque 1 point.',
    async load(){const {data}=await db.from('mix_items').select('id,data').eq('kind','duo');
      return (data||[]).filter(r=>r.data&&r.data.q&&r.data.answer!=null).map(r=>({id:r.id,q:r.data.q,choices:(r.data.options&&r.data.options.length===2)?r.data.options:['Avant','Après'],answer:Number(r.data.answer)}));}},
  /* La carte : un lieu, chaque équipe le place d'un toucher sur une carte sans noms ; la plus proche gagne.
     La réponse enregistrée est la distance en km (v), avec le point touché (lat, lng).
     Contenu : mix_items kind 'carte', data {label, lat, lng, q (par défaut « Où se trouve … ? »), view:[lat, lng, zoom] (vue de départ, le monde par défaut)}. */
  carte:{name:'La carte',type:'closest',rule:'Placez le lieu sur la carte d\'un toucher. L\'équipe la plus proche gagne la manche.',
    async load(){const {data}=await db.from('mix_items').select('id,data').eq('kind','carte');
      return (data||[]).filter(r=>r.data&&r.data.label&&r.data.lat!=null&&r.data.lng!=null).map(r=>{const d=r.data;
        return {id:r.id,q:d.q||'Où se trouve '+d.label+' ?',map:true,label:d.label,lat:Number(d.lat),lng:Number(d.lng),view:d.view||null,answer:0};});}},
  /* La timeline : un événement, chaque équipe écrit l'année ; la plus proche gagne.
     Contenu : mix_items kind 'timeline', data {label, year} (ou date 'AAAA-MM-JJ', dont seule l'année compte). */
  timeline:{name:'La timeline',type:'closest',rule:'Écrivez l\'année de l\'événement. L\'équipe la plus proche gagne la manche.',
    async load(){const {data}=await db.from('mix_items').select('id,data').eq('kind','timeline');
      return (data||[]).map(r=>{const d=r.data||{},y=d.year!=null?Number(d.year):d.date?parseInt(d.date,10):NaN;
        return d.label&&!isNaN(y)?{id:r.id,q:d.label+' : en quelle année ?',answer:y,year:true}:null;}).filter(Boolean);}},
  /* type 'find' : Le zoom. Une image très zoomée se dézoome pendant le chrono (télé) ; chaque équipe tape ce que c'est.
     Mauvaise réponse : saisie bloquée 5 s. La première équipe qui trouve marque 2 points, les suivantes 1.
     Contenu : mix_items kind 'zoom', data {label, image, alts:[autres réponses acceptées], x, y (point zoomé, en %, 50 par défaut), q}. */
  zoom:{name:'Le zoom',type:'find',rule:'Une image très zoomée se dézoome peu à peu. Tapez ce que c\'est : 2 points pour la première équipe qui trouve, 1 point pour les suivantes.',
    async load(){const {data}=await db.from('mix_items').select('id,data').eq('kind','zoom');
      return (data||[]).filter(r=>r.data&&r.data.label&&r.data.image).map(r=>{const d=r.data;
        return {id:r.id,q:d.q||'Qu\'est-ce que c\'est ?',zoom:d.image,answer:d.label,alts:d.alts||[],fx:d.x!=null?d.x:50,fy:d.y!=null?d.y:50};});}},
  /* type 'race' : plusieurs sons en même temps sur la télé. La première équipe qui trouve un son marque 2 points ;
     le son joue encore RACE_GRACE ms, et chaque autre équipe qui le trouve pendant ce temps marque 1 point. */
  mixed:{name:'Le Mixed',type:'race',seconds:120,rule:MIXED_SOUNDS+' sons jouent en même temps. Tapez le titre, l\'artiste ou l\'œuvre. 2 points pour la première équipe qui trouve un son, 1 point pour les autres dans les 5 secondes.',
    async load(){
      const [t,k]=await Promise.all([db.from('bt_themes').select('id,name,label,in_mixed'),db.from('bt_tracks').select('id,theme_id,title,artist,work,cover_url,deezer_id').not('deezer_id','is',null)]);
      const themes=(t.data||[]).filter(x=>x.in_mixed!==false),tracks=k.data||[],out=[],usedIds=new Set();let last=null;
      // une manche = un thème au hasard + MIXED_SOUNDS morceaux sans deux fois la même œuvre ou le même artiste
      for(let n=0;n<40;n++){
        // pas deux fois de suite le même thème, et jamais deux fois le même morceau dans la partie
        const pool=themes.length>1?themes.filter(x=>x.id!==last):themes,th=pool[Math.floor(Math.random()*pool.length)];if(!th)break;
        const used=new Set(),pick=[];
        for(const x of shuffle(tracks.filter(x=>x.theme_id===th.id&&!usedIds.has(x.id)))){const key=normTxt(x.work||String(x.artist||'').split(/,|&| feat/i)[0]);if(used.has(key))continue;used.add(key);pick.push(x);if(pick.length>=MIXED_SOUNDS)break;}
        if(pick.length<MIXED_SOUNDS)continue;
        pick.forEach(x=>usedIds.add(x.id));last=th.id;
        out.push({id:'mx'+n,q:th.name,theme:th.name,tracks:pick.map(x=>({id:x.id,title:x.title,artist:x.artist,work:th.label?x.work:null,cover:x.cover_url,dz:x.deezer_id}))});
      }
      return out;}},
};
// durée d'une manche : 1 min, sauf les jeux qui en demandent plus (le Mixed : 2 min)
function stepSeconds(step){return (step&&GAMES[step.kind]&&GAMES[step.kind].seconds)||ROUND_SECONDS;}

/* ── Comparaison des réponses tapées (fautes tolérées) ──
   on ignore majuscules, accents, ponctuation et petits mots ; quelques fautes selon la longueur ;
   un seul mot important peut suffire pour un titre long */
const STOP=new Set('le la les l un une des de du d et a au aux en the of and an to in on my me you your it is feat ft'.split(' '));
const COMMON=new Set('love amour vie life baby girl boy man woman time temps monde world night nuit jour day coeur heart toi moi dance danse song chanson party fete fille garcon reine roi king queen petit petite grand grande'.split(' '));
function normTxt(s){return String(s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\(.*?\)|\[.*?\]/g,' ').replace(/['’`]/g,' ').replace(/[^a-z0-9]+/g,' ').trim();}
function words(s){return normTxt(s).split(' ').filter(w=>w&&!STOP.has(w));}
function lev(a,b){if(a===b)return 0;const m=a.length,n=b.length;if(!m)return n;if(!n)return m;let p=Array.from({length:n+1},(_,j)=>j);for(let i=1;i<=m;i++){const c=[i];for(let j=1;j<=n;j++)c[j]=Math.min(p[j]+1,c[j-1]+1,p[j-1]+(a[i-1]===b[j-1]?0:1));p=c;}return p[n];}
function tol(len){return len<=4?0:len<=8?1:2;}
function close(a,b){return lev(a,b)<=tol(Math.max(a.length,b.length));}
function matchOne(answer,target){
  const A=words(answer),T=words(target);if(!A.length||!T.length)return false;
  const a=A.join(''),t=T.join('');
  if(a.length<3)return false;
  if(close(a,t))return true;                                   // toute la réponse, sans espaces
  // tous les mots tapés se retrouvent dans la cible
  const all=A.every(w=>T.some(x=>close(w,x)));
  if(all&&(A.length>=2||(A[0].length>=5&&!COMMON.has(A[0]))||T.length===1))return true;
  return false;
}
// ce qu'on peut taper pour un morceau : l'œuvre (films, séries, Disney…), sinon le titre ou l'artiste
// films, séries… : le nom de l'œuvre ou le titre du morceau (« Le Roi Lion » ou « Hakuna Matata ») ; musique : le titre ou l'artiste
function targetsOf(tr){if(tr.work)return [tr.work,tr.title].filter(Boolean);return [tr.title,...String(tr.artist||'').split(/,|&| feat\.? | ft\.? /i).map(x=>x.trim()).filter(Boolean)];}
function labelTrack(tr){return tr.work||tr.title;}
function subTrack(tr){return tr.work?tr.title:tr.artist;}
function findTrack(answer,tracks){return tracks.find(tr=>targetsOf(tr).some(t=>matchOne(answer,t)))||null;}
/* qui a trouvé quoi : { idMorceau: {team, t (premier), also:[équipes arrivées dans les RACE_GRACE ms]} } */
function raceOwners(answers){
  const all={};for(const a of answers)for(const f of ((a.answer&&a.answer.found)||[]))(all[f.id]=all[f.id]||[]).push({team:a.team_id,t:f.t});
  const own={};for(const [id,l] of Object.entries(all)){l.sort((x,y)=>x.t-y.t);own[id]={team:l[0].team,t:l[0].t,also:l.slice(1).filter(x=>x.t-l[0].t<=RACE_GRACE&&x.team!==l[0].team).map(x=>x.team)};}
  return own;
}

/* tire les manches du programme */
async function buildSteps(program){
  const total=program.total||10,pools={};
  for(const k of (program.games||[]).filter(k=>GAMES[k]))pools[k]=shuffle(await GAMES[k].load());
  // un jeu encore sans contenu est ignoré : ses manches vont aux autres jeux cochés
  const kinds=Object.keys(pools).filter(k=>pools[k].length);
  if(!kinds.length)return [];
  // répartition : chaque jeu coché a sa part, le reste tombe au hasard
  const count={};kinds.forEach(k=>count[k]=Math.floor(total/kinds.length));
  shuffle([...kinds]).slice(0,total%kinds.length).forEach(k=>count[k]++);
  const list=kinds.map(k=>pools[k].slice(0,count[k]).map(item=>({kind:k,item})));
  return shuffle(list.flat());
}

/* calcule le résultat d'une manche à partir des réponses */
function computeResult(step,answers,teams){
  const g=GAMES[step.kind],res={answers:{},winners:[]};
  answers.forEach(a=>{res.answers[a.team_id]=a.answer;});
  if(g.type==='race'){
    const own=raceOwners(answers),pts={};Object.values(own).forEach(o=>{pts[o.team]=(pts[o.team]||0)+2;o.also.forEach(x=>{pts[x]=(pts[x]||0)+1;});});
    res.owners=own;res.points=pts;res.winners=Object.keys(pts).map(Number);
    return res;
  }
  if(g.type==='find'){
    const ok=answers.filter(a=>a.answer&&a.answer.v!=null&&a.answer.t).sort((x,y)=>x.answer.t-y.answer.t),pts={};
    ok.forEach((a,i)=>{pts[a.team_id]=i===0?2:1;});res.points=pts;res.winners=ok.map(a=>a.team_id);return res;
  }
  if(g.type==='pick'){res.winners=answers.filter(a=>a.answer&&a.answer.v===step.item.answer).map(a=>a.team_id);return res;}
  if(g.type==='closest'){
    const ok=answers.filter(a=>a.answer!=null&&a.answer.v!=null&&!isNaN(a.answer.v));
    if(ok.length){const d=a=>Math.abs(Number(a.answer.v)-step.item.answer);const best=Math.min(...ok.map(d));res.winners=ok.filter(a=>d(a)===best).map(a=>a.team_id);}
  }
  return res;
}

async function loadState(code){
  const {data:s}=await db.from('mix_sessions').select('*').eq('code',code).maybeSingle();
  if(!s)return null;
  const {data:t}=await db.from('mix_teams').select('*').eq('session_id',s.id).order('created_at').order('id');
  let answers=[];
  if(s.status==='playing'){const {data:a}=await db.from('mix_answers').select('*').eq('session_id',s.id).eq('step',s.step);answers=a||[];}
  return {s,teams:t||[],answers};
}

/* passe la manche en « réponse affichée » : une seule fois, même si plusieurs téléphones le demandent en même temps */
async function revealStep(st){
  const s=st.s,step=s.steps[s.step];if(!step||s.phase!=='play')return;
  const {data:a}=await db.from('mix_answers').select('*').eq('session_id',s.id).eq('step',s.step);
  const result=computeResult(step,a||[],st.teams);
  const {data:upd}=await db.from('mix_sessions').update({phase:'reveal',result}).eq('id',s.id).eq('step',s.step).eq('phase','play').select();
  if(!upd||!upd.length)return;
  for(const id of result.winners){const t=st.teams.find(x=>x.id===id);if(t)await db.from('mix_teams').update({score:(t.score||0)+((result.points&&result.points[id])||1)}).eq('id',id);}
}
async function nextStep(st){
  const s=st.s,n=s.step+1;
  if(n>=s.steps.length){await db.from('mix_sessions').update({status:'done'}).eq('id',s.id).eq('step',s.step);return;}
  await db.from('mix_sessions').update({step:n,phase:'intro',result:null,ends_at:null}).eq('id',s.id).eq('step',s.step).eq('phase','reveal');
}
// « Commencer » : on passe à la question ; « Lancer le chrono » : la saisie et le chrono démarrent
// (une seule fois, même si deux téléphones appuient en même temps)
async function startStep(st){
  const s=st.s;
  if(s.phase==='intro')await db.from('mix_sessions').update({phase:'question'}).eq('id',s.id).eq('step',s.step).eq('phase','intro');
  else if(s.phase==='question')await db.from('mix_sessions').update({phase:'play',ends_at:new Date(Date.now()+stepSeconds(s.steps[s.step])*1000).toISOString()}).eq('id',s.id).eq('step',s.step).eq('phase','question');
}
/* la manche est-elle finie ? (chrono, ou tout le monde a répondu, ou tous les sons trouvés) */
function stepDone(st){
  const s=st.s,step=s.steps[s.step];if(!step)return false;
  // fin du chrono : on attend END_GRACE de plus, pour que les réponses envoyées à la dernière seconde soient enregistrées
  if(s.ends_at&&Date.now()>new Date(s.ends_at).getTime()+END_GRACE)return true;
  // tous les sons trouvés, et le délai de 5 s du dernier écoulé
  // toutes les équipes ont abandonné (« Abandonner » : on peut continuer à jouer, mais si tout le monde abandonne, la manche passe)
  const ans=id=>{const a=st.answers.find(x=>x.team_id===id);return a&&a.answer;};
  if(st.teams.length&&st.teams.every(t=>ans(t.id)&&ans(t.id).giveup))return true;
  if(GAMES[step.kind].type==='race'){const o=Object.values(raceOwners(st.answers));return o.length>=step.item.tracks.length&&o.every(x=>Date.now()-x.t>RACE_GRACE);}
  return st.teams.every(t=>{const a=ans(t.id);return a&&(a.v!=null||a.giveup);});
}
function secondsLeft(s){return s&&s.ends_at?Math.max(0,Math.ceil((new Date(s.ends_at).getTime()-Date.now())/1000)):0;}
function answerText(step,ans){if(ans&&ans.v==null&&ans.giveup)return 'Abandon';if(step.item.map)return ans&&ans.v!=null?fmtNum(Math.round(ans.v))+' km':'-';if(step.item.zoom)return ans&&ans.v!=null?String(ans.v):'Pas trouvé';if(ans&&ans.v!=null&&step.item.year)return String(ans.v);if(!ans||ans.v==null)return '-';if(step.item.choices)return step.item.choices[ans.v]||'-';return fmtNum(ans.v)+(step.item.unit?(step.item.unit==='%'?' %':' '+step.item.unit):'');}
function correctText(step){if(step.item.map)return step.item.label;if(step.item.zoom)return step.item.answer;if(step.item.year)return String(step.item.answer);if(step.item.choices)return step.item.choices[step.item.answer];return fmtNum(step.item.answer)+(step.item.unit?(step.item.unit==='%'?' %':' '+step.item.unit):'');}

/* Le zoom : la réponse tapée correspond-elle ? */
function zoomMatch(v,item){return [item.answer,...(item.alts||[])].some(t=>matchOne(v,t));}
/* Le zoom : grossissement de l'image à l'instant présent (ZOOM_MAX au départ, 1 à la fin du chrono) */
const ZOOM_MAX=8;
function zoomScale(s){const step=s.steps[s.step];if(s.phase!=='play'||!s.ends_at)return s.phase==='reveal'?1:ZOOM_MAX;
  const d=stepSeconds(step)*1000,p=Math.min(1,Math.max(0,1-(new Date(s.ends_at).getTime()-Date.now())/d));
  return 1+(ZOOM_MAX-1)*Math.pow(1-p,2.2);}

/* ── La carte (Leaflet, fond de carte sans noms) ── */
let _borders=null;
function borders(){return _borders||(_borders=fetch('https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@master/geojson/ne_110m_admin_0_boundary_lines_land.geojson').then(r=>r.json()).catch(()=>null));}
function kmBetween(a,b){const R=6371,r=x=>x*Math.PI/180,dLa=r(b.lat-a.lat),dLo=r(b.lng-a.lng);
  const h=Math.sin(dLa/2)**2+Math.cos(r(a.lat))*Math.cos(r(b.lat))*Math.sin(dLo/2)**2;return 2*R*Math.asin(Math.sqrt(h));}
function cssVar(v){const m=/var\((--[^)]+)\)/.exec(v);return m?getComputedStyle(document.documentElement).getPropertyValue(m[1]).trim()||'#888':v;}
function newMap(el,item){
  const m=L.map(el,{zoomControl:false,attributionControl:true,worldCopyJump:true,zoomSnap:.25,minZoom:0});
  // vue satellite, sans aucun nom ; les frontières sont ajoutées par-dessus (Natural Earth)
  m.attributionControl.setPrefix(false);
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',{attribution:'© Esri',maxZoom:12}).addTo(m);
  borders().then(g=>{if(g&&el._map===m)L.geoJSON(g,{interactive:false,style:{color:'#fff',weight:1,opacity:.55}}).addTo(m);});
  // vue de départ : celle du lieu (ex. la France), sinon le monde entier
  const v=item.view;if(v)m.setView([v[0],v[1]],v[2]);else m.fitBounds([[-50,-165],[72,180]]);el._map=m;
  // la carte se recale si sa taille change (rotation, clavier, écran)
  if(window.ResizeObserver)new ResizeObserver(()=>m.invalidateSize()).observe(el);
  return m;
}
function pin(color,big){return L.divIcon({className:'',html:`<div class="pin" style="background:${color}${big?';width:26px;height:26px':''}"></div>`,iconSize:big?[26,26]:[22,22],iconAnchor:big?[13,13]:[11,11]});}
/* fin de manche : le vrai lieu en vert, le point de chaque équipe à sa couleur, relié au vrai lieu */
function revealMap(id,item,answers,teams){
  const el=document.getElementById(id);if(!el||el._map)return;const m=newMap(el,item),pts=[[item.lat,item.lng]];
  teams.forEach((t,i)=>{const a=answers[t.id];if(!a||a.lat==null)return;const c=cssVar(teamColor(i));
    L.polyline([[a.lat,a.lng],[item.lat,item.lng]],{color:c,weight:3,dashArray:'6 6',opacity:.9}).addTo(m);
    L.marker([a.lat,a.lng],{icon:pin(c)}).addTo(m);pts.push([a.lat,a.lng]);});
  L.marker([item.lat,item.lng],{icon:pin('#4ade80',true),zIndexOffset:1000}).addTo(m);
  if(pts.length>1)m.fitBounds(pts,{padding:[50,50],maxZoom:6});else m.setView([item.lat,item.lng],5);
  setTimeout(()=>m.invalidateSize(),50);
}
