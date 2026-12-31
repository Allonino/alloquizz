// la base ne renvoie que 1 000 lignes par requête : on lit les morceaux par paquets
async function btAll(mk){const out=[];for(let i=0;;i+=1000){const {data,error}=await mk().range(i,i+999);if(error)return {data:out,error};out.push(...(data||[]));if(!data||data.length<1000)return {data:out};}}
/* Le Mixé : code partagé entre le téléphone (mixe.html) et l'écran TV (mixe-tv.html).
   Tables :
   - mix_sessions : code, status ('lobby' équipes | 'playing' | 'done'), host_team (équipe qui règle le programme),
     program {games:[clés des jeux cochés], total:nombre de manches} : le jeu répartit les manches et les mélange, chaque manche dure ROUND_SECONDS, steps [{kind, item}] (tirés au lancement),
     step (manche en cours), phase ('intro' : nom du jeu + règle, « Commencer le chrono » | 'play' | 'reveal'), ends_at (fin du chrono), result (réponses, gagnants)
   - mix_teams : session_id, name, score (members et ready ne servent plus)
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
  prix:{name:'Le juste nombre',type:'closest',rule:'Donnez le nombre. 2 points pour l\'équipe la plus proche, 1 point pour la deuxième.',
    async load(){const {data}=await db.from('jp_items').select('id,question,price,storage_path,image_url').or('storage_path.is.null,storage_path.neq.%');
      return (data||[]).filter(r=>r.price!=null).map(r=>({id:r.id,q:r.question,answer:Number(r.price),unit:r.storage_path||'',image:r.image_url||null}));}},
  baro:{name:'Le baromètre',type:'closest',rule:'Donnez le pourcentage. 2 points pour l\'équipe la plus proche, 1 point pour la deuxième.',
    async load(){const {data}=await db.from('jp_items').select('id,question,price,image_url,source').eq('storage_path','%');
      // la source sous la question, sans le lien : « Ifop, octobre 2021 »
      return (data||[]).filter(r=>r.price!=null).map(r=>({id:r.id,q:r.question,answer:Number(r.price),unit:'%',image:r.image_url||null,max:100,source:String(r.source||'').split(/\s+-\s+https?:|\s*https?:/)[0].trim()}));}},
  /* type 'pick' : plusieurs propositions, une seule bonne (ici : la fausse parmi 4 affirmations).
     Chaque équipe qui trouve marque 1 point. Contenu : mix_items kind 'vraifaux',
     data {theme, statements:[4], answer:index (ou false:index), prompt:'laquelle est vraie ?' (par défaut « laquelle est fausse ? »)}. */
  vraifaux:{name:'Vrai ou faux',type:'pick',rule:'4 propositions, une seule est la bonne réponse à la question. Trouvez-la : chaque équipe qui la trouve marque 1 point.',
    async load(){const {data}=await db.from('mix_items').select('id,data').eq('kind','vraifaux');
      return (data||[]).filter(r=>r.data&&Array.isArray(r.data.statements)&&r.data.statements.length>=2).map(r=>{
        const d=r.data,order=shuffle(d.statements.map((_,i)=>i));
        const pr=d.prompt||'laquelle est fausse ?',good=d.answer!=null?d.answer:d.false;
        return {id:r.id,q:d.theme?d.theme+' : '+pr:pr.charAt(0).toUpperCase()+pr.slice(1),choices:order.map(i=>d.statements[i]),answer:order.indexOf(good)};});}},
  /* Qui a dit ça ? : une citation, 4 personnes, une seule l'a dite. Même fonctionnement que Vrai ou faux.
     Contenu : mix_items kind 'quidit', data {quote, choices:[4], answer:index}. */
  quidit:{name:'Qui a dit ça ?',type:'pick',rule:'Une citation, 4 personnes. Trouvez qui l\'a dite : chaque équipe qui trouve marque 1 point.',
    async load(){const {data}=await db.from('mix_items').select('id,data').eq('kind','quidit');
      return (data||[]).filter(r=>r.data&&r.data.quote&&Array.isArray(r.data.choices)&&r.data.answer!=null).map(r=>{const d=r.data,order=shuffle(d.choices.map((_,i)=>i));
        return {id:r.id,q:'« '+d.quote+' »',choices:order.map(i=>d.choices[i]),answer:order.indexOf(Number(d.answer))};});}},
  /* Avant ou après : une question, deux réponses dont les mots changent selon la question (avant / après, vrai / faux, plus / moins…).
     Même fonctionnement que Vrai ou faux. Contenu : mix_items kind 'duo', data {q, options:[2] (par défaut Avant, Après), answer:index}. */
  duo:{name:'Avant ou après',type:'pick',rule:'Une question, deux réponses possibles. Choisissez la bonne : chaque équipe qui la trouve marque 1 point.',
    async load(){const {data}=await db.from('mix_items').select('id,data').eq('kind','duo');
      return (data||[]).filter(r=>r.data&&r.data.q&&r.data.answer!=null).map(r=>({id:r.id,q:r.data.q,choices:(r.data.options&&r.data.options.length===2)?r.data.options:['Avant','Après'],answer:Number(r.data.answer),detail:r.data.detail||''}));}},
  /* Plus ou moins : une question, deux réponses (« Plus » / « Moins », ou deux noms à comparer). Même fonctionnement qu'Avant ou après.
     Contenu : mix_items kind 'plusmoins', data {q, options:[2] (par défaut Plus, Moins), answer:index}. */
  plusmoins:{name:'Plus ou moins',type:'pick',rule:'Une question, deux réponses possibles. Choisissez la bonne : chaque équipe qui la trouve marque 1 point.',
    async load(){const {data}=await db.from('mix_items').select('id,data').eq('kind','plusmoins');
      return (data||[]).filter(r=>r.data&&r.data.q&&r.data.answer!=null).map(r=>({id:r.id,q:r.data.q,choices:(r.data.options&&r.data.options.length===2)?r.data.options:['Plus','Moins'],answer:Number(r.data.answer),detail:r.data.detail||''}));}},
  /* La carte : un lieu, chaque équipe le place d'un toucher sur une carte sans noms ; la plus proche gagne.
     La réponse enregistrée est la distance en km (v), avec le point touché (lat, lng).
     Contenu : mix_items kind 'carte', data {label, lat, lng, q (par défaut « Où se trouve … ? »), view:[lat, lng, zoom] (vue de départ, le monde par défaut)}. */
  carte:{name:'La carte',type:'closest',rule:'Placez le lieu sur la carte d\'un toucher. 2 points pour l\'équipe la plus proche, 1 point pour la deuxième.',
    async load(){const {data}=await db.from('mix_items').select('id,data').eq('kind','carte');
      return (data||[]).filter(r=>r.data&&r.data.label&&r.data.lat!=null&&r.data.lng!=null).map(r=>{const d=r.data;
        return {id:r.id,q:d.q||'Où se trouve '+d.label+' ?',map:true,label:d.label,lat:Number(d.lat),lng:Number(d.lng),view:d.view||null,answer:0};});}},
  /* La timeline : un événement, chaque équipe écrit l'année ; la plus proche gagne.
     Contenu : mix_items kind 'timeline', data {label, year} (ou date 'AAAA-MM-JJ', dont seule l'année compte). */
  timeline:{name:'La timeline',type:'closest',rule:'Écrivez l\'année de l\'événement. 2 points pour l\'équipe la plus proche, 1 point pour la deuxième.',
    async load(){const {data}=await db.from('mix_items').select('id,data').eq('kind','timeline');
      return (data||[]).map(r=>{const d=r.data||{},y=d.year!=null?Number(d.year):d.date?parseInt(d.date,10):NaN;
        return d.label&&!isNaN(y)?{id:r.id,q:d.label+' : en quelle année ?',answer:y,year:true}:null;}).filter(Boolean);}},
  /* type 'find' : Le zoom. Une image très zoomée se dézoome pendant le chrono (télé) ; chaque équipe tape ce que c'est.
     Mauvaise réponse : saisie bloquée 5 s. La première équipe qui trouve marque 1 point et la manche s'arrête.
     Contenu : mix_items kind 'zoom', data {label, image, alts:[autres réponses acceptées], x, y (point zoomé, en %, 50 par défaut), q}. */
  zoom:{name:'Le zoom',type:'find',rule:'Une image très zoomée se dézoome peu à peu. Buzzez quand vous savez : l\'image s\'arrête et vous avez 10 secondes pour écrire. Erreur : votre équipe ne peut plus buzzer pendant 10 secondes. La première équipe qui trouve marque 1 point.',
    async load(){const {data}=await db.from('mix_items').select('id,data').eq('kind','zoom');
      return (data||[]).filter(r=>r.data&&r.data.label&&r.data.image).map(r=>{const d=r.data;
        return {id:r.id,q:d.q||'Qu\'est-ce que c\'est ?',zoom:d.image,answer:d.label,alts:d.alts||[],fx:d.x!=null?d.x:50,fy:d.y!=null?d.y:50};});}},
  /* type 'list' : La liste. Une catégorie, chaque équipe tape le plus d'éléments possible pendant le chrono ;
     l'équipe qui en trouve le plus gagne la manche. Réponse : answer.list = [index des éléments trouvés].
     Contenu : mix_items kind 'liste', data {q, items:[[nom affiché, autres réponses acceptées…], …]}. */
  liste:{name:'La liste',perRound:3,type:'list',rule:'Une catégorie : tapez le plus de réponses possible avant la fin du chrono. L\'équipe qui en trouve le plus gagne la manche.',
    async load(){const {data}=await db.from('mix_items').select('id,data').eq('kind','liste');
      return (data||[]).filter(r=>r.data&&r.data.q&&Array.isArray(r.data.items)&&r.data.items.length>=3).map(r=>({id:r.id,q:r.data.q,items:r.data.items.map(x=>Array.isArray(x)?x:[x]),list:true}));}},
  /* type 'race' : plusieurs sons en même temps sur la télé. La première équipe qui trouve un son marque 1 point ;
     le son joue encore RACE_GRACE ms, et chaque autre équipe qui le trouve pendant ce temps marque 0,5 point. */
  mixed:{name:'Le Mixed blindtest',perRound:3,type:'race',seconds:120,rule:MIXED_SOUNDS+' musiques jouent en même temps. 1 point pour la première équipe qui trouve un son, 0,5 point pour les autres dans les 5 secondes.',
    async load(P){
      const [t,k]=await Promise.all([db.from('bt_themes').select('id,name,label,in_mixed'),btAll(()=>db.from('bt_tracks').select('id,theme_id,title,artist,work,cover_url,deezer_id').not('deezer_id','is',null).order('id'))]);
      const themes=(t.data||[]).filter(x=>x.in_mixed!==false),tracks=k.data||[],out=[],usedIds=new Set();let last=null;
      // une manche = un thème au hasard + MIXED_SOUNDS morceaux sans deux fois la même œuvre ou le même artiste
      for(let n=0;n<40;n++){
        // pas deux fois de suite le même thème, et jamais deux fois le même morceau dans la partie
        const pool=themes.length>1?themes.filter(x=>x.id!==last):themes,th=pool[Math.floor(Math.random()*pool.length)];if(!th)break;
        const used=new Set(),pick=[];
        for(const x of freshFirst(shuffle(tracks.filter(x=>x.theme_id===th.id&&!usedIds.has(x.id))),x=>(P||{})['son:'+x.id]||0)){const key=normTxt(x.work||String(x.artist||'').split(/,|&| feat/i)[0]);if(used.has(key))continue;used.add(key);pick.push(x);if(pick.length>=MIXED_SOUNDS)break;}
        if(pick.length<MIXED_SOUNDS)continue;
        pick.forEach(x=>usedIds.add(x.id));last=th.id;
        const f=mixedFind(th.name,pick);
        out.push({id:'mx'+n,q:th.name,theme:th.name,find:f.say,tracks:pick.map(x=>({id:x.id,title:x.title,artist:x.artist,work:th.label?x.work:null,cover:x.cover_url,dz:x.deezer_id,find:f.mode}))});
      }
      return out;}},
  /* type 'rank' : Le podium. Classer les éléments dans l'ordre (questions du jeu Le Podium : podium_questions / podium_items).
     item {q, items:[noms dans l'ordre affiché], order:[index affichés dans le bon ordre]} ; réponse v = [index affichés, dans l'ordre choisi].
     L'équipe qui place le plus d'éléments au bon rang gagne la manche (1 point, égalité : chacune). */
  podium:{name:'Le podium',type:'rank',perRound:3,rule:'Faites glisser les éléments pour les classer dans l\'ordre. L\'équipe qui en place le plus au bon rang gagne la manche.',
    async load(){const {data}=await db.from('podium_questions').select('id,question,podium_items(name,correct_rank,image_url,detail)');
      return (data||[]).filter(r=>(r.podium_items||[]).length>=3).map(r=>{const good=[...r.podium_items].sort((a,b)=>a.correct_rank-b.correct_rank);
        const shown=shuffle([...good]);return {id:'pd'+r.id,q:r.question,items:shown.map(x=>x.name),imgs:shown.map(x=>x.image_url||''),details:shown.map(x=>x.detail||''),order:good.map(x=>shown.indexOf(x))};});}},
  /* type 'blind' : Le blind test. Une musique ; une équipe buzze, la musique et le chrono s'arrêtent, elle a 15 s pour écrire.
     Erreur : son équipe ne peut plus buzzer pendant 6 s. Réponse : answer.parts = {title|artist|work: heure}. */
  blindtest:{name:'Le blind test',type:'blind',buzzMs:15000,buzzLock:6000,rule:'Une musique. Buzzez quand vous savez : la musique s\'arrête et vous avez 15 secondes pour écrire. Erreur : votre équipe ne peut plus buzzer pendant 6 secondes.',
    async load(){
      const [t,k]=await Promise.all([db.from('bt_themes').select('id,name,label'),btAll(()=>db.from('bt_tracks').select('id,theme_id,title,artist,work,cover_url,deezer_id').not('deezer_id','is',null).order('id'))]);
      const themes=t.data||[],tracks=shuffle(k.data||[]),out=[],used=new Set();let last=null;
      for(let n=0;n<60&&out.length<40;n++){
        const pool=themes.length>1?themes.filter(x=>x.id!==last):themes,th=pool[Math.floor(Math.random()*pool.length)];if(!th)break;
        const tr=tracks.find(x=>x.theme_id===th.id&&!used.has(x.id));if(!tr)continue;used.add(tr.id);last=th.id;
        const one=BLIND_ONE[th.name]||(th.label?{name:th.label,say:'le nom ('+th.label.toLowerCase()+')'}:null);
        const music=!one&&String(tr.artist||'').trim();
        out.push({id:'bt'+tr.id,q:th.name,theme:th.name,track:{id:tr.id,title:tr.title,artist:tr.artist,work:tr.work,cover:tr.cover_url,dz:tr.deezer_id},
          parts:music?['title','artist']:one?['work']:['title'],partNames:music?{title:'Titre',artist:'Artiste'}:one?{work:one.name}:{title:'Titre'},
          title:!!(one&&one.title),find:music?'le titre et l\'artiste, 1 point chacun':one?one.say:'le titre'});
      }
      return out;}},
};
/* Le blind test (une musique, au buzzer) : ce qu'il faut trouver selon le thème. Musique : le titre et l'artiste, 1 point chacun
   (la première équipe qui trouve chaque partie). Les autres thèmes : une seule réponse, 1 point. */
const BLIND_ONE={
  'Disney':{name:'Disney',say:'le nom du Disney ou le titre de la chanson',title:true},
  'Films':{name:'Film',say:'le nom du film'},
  'Séries':{name:'Série',say:'le nom de la série'},
  'Émissions TV':{name:'Émission',say:'le nom de l\'émission'},
  'Dessins animés':{name:'Dessin animé',say:'le nom du dessin animé'},
  'Cris d\'animaux':{name:'Animal',say:'l\'animal'},
};
// qui a trouvé quoi : {partie: {team, t}} (la première équipe pour chaque partie)
function blindGot(answers){const got={};for(const a of answers){const p=(a.answer&&a.answer.parts)||{};for(const [k,t] of Object.entries(p)){if(!got[k]||t<got[k].t)got[k]={team:a.team_id,t};}}return got;}
// parties trouvées par la réponse tapée, parmi celles qui restent
function blindMatch(v,item,got){
  const tr=item.track,left=item.parts.filter(p=>!got[p]),arts=String(tr.artist||'').split(/,|&| feat\.? | ft\.? /i).map(x=>x.trim()).filter(Boolean);
  if(item.parts[0]==='work')return left.includes('work')&&[tr.work||tr.title,...(item.title&&tr.work?[tr.title]:[])].filter(Boolean).some(t=>found(v,t))?['work']:[];
  // titre et artiste peuvent être tapés ensemble, dans n'importe quel ordre : chacun est repéré dans la réponse
  let t=found(v,tr.title),a=arts.some(x=>found(v,x));
  if(!t&&!a&&arts.some(x=>matchOne(v,tr.title+' '+x)||matchOne(v,x+' '+tr.title))){t=true;a=true;}
  return left.filter(p=>(p==='title'&&t)||(p==='artist'&&a));
}
/* Le Mixed blindtest : ce qu'il faut trouver selon le thème (annoncé sur l'écran du jeu).
   mode : 'title' titre seul, 'artist' artiste seul, 'title_artist' il faut le titre ET l'artiste (tapés ensemble ou l'un après l'autre),
   'work' nom de l'œuvre seul, 'work_title' œuvre ou titre ('both' titre ou artiste : anciennes parties).
   Les thèmes de musique (pas dans la liste) : à chaque manche, au hasard, le titre, l'artiste ou les deux
   (l'artiste seulement si tous les morceaux de la manche en ont un). */
const MIXED_FIND={
  'Séries':{mode:'work',say:'le nom de la série'},
  'Dessins animés':{mode:'work',say:'le nom du dessin animé'},
  'Émissions TV':{mode:'work',say:'le nom de l\'émission'},
  'Disney':{mode:'work_title',say:'le nom du Disney ou le titre de la chanson'},
  'Films':{mode:'work_title',say:'le nom du film ou le titre de la musique'},
};
const MIXED_MUSIC={title:'le titre',artist:'l\'artiste',title_artist:'le titre et l\'artiste'};
function mixedFind(theme,tracks){if(MIXED_FIND[theme])return MIXED_FIND[theme];
  // musique : le titre ou l'artiste, l'un ou l'autre suffit
  return (tracks||[]).every(x=>String(x.artist||'').trim())?{mode:'both',say:'le titre ou l\'artiste'}:{mode:'title',say:MIXED_MUSIC.title};}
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
  // réponse identique (même très courte : « do », « la », « Po »)
  const na=normTxt(answer),nt=normTxt(target);if(na&&na===nt)return true;
  const A=words(answer),T=words(target);if(!A.length||!T.length)return false;
  const a=A.join(''),t=T.join('');
  if(a.length<3)return false;
  if(close(a,t))return true;                                   // toute la réponse, sans espaces
  // tous les mots tapés se retrouvent dans la cible
  const all=A.every(w=>T.some(x=>close(w,x)));
  if(all&&(A.length>=2||(A[0].length>=5&&!COMMON.has(A[0]))||T.length===1))return true;
  // la bonne réponse avec un mot en plus (« Océan Atlantique », « le fleuve Nil »)
  if(t.length>=4&&A.length===T.length+1&&T.every(x=>A.some(w=>close(w,x))))return true;
  return false;
}
// ce qu'on peut taper pour un morceau : l'œuvre (films, séries, Disney…), sinon le titre ou l'artiste
// la réponse contient la cible en entier, au milieu d'autres mots : « seven nation army white stripes » contient le titre ET l'artiste
// (un seul mot courant comme « love » ne suffit pas : il faut alors la réponse exacte)
function inAnswer(answer,target){
  const A=words(answer),T=words(target);if(!A.length||!T.length||T.join('').length<3)return false;
  if(T.length===1&&COMMON.has(T[0]))return false;
  return T.every(x=>A.some(w=>close(w,x)));
}
function found(v,t){return matchOne(v,t)||inAnswer(v,t);}
// films, séries… : le nom de l'œuvre ou le titre du morceau (« Le Roi Lion » ou « Hakuna Matata ») ; musique : le titre ou l'artiste
function targetsOf(tr){
  const artists=()=>String(tr.artist||'').split(/,|&| feat\.? | ft\.? /i).map(x=>x.trim()).filter(Boolean);
  if(tr.find==='work')return [tr.work||tr.title].filter(Boolean);
  if(tr.find==='work_title')return [tr.work,tr.title].filter(Boolean);
  if(tr.find==='title')return [tr.title].filter(Boolean);
  if(tr.find==='artist')return artists();
  if(tr.find==='both')return [tr.title,...artists()].filter(Boolean);
  if(tr.work)return [tr.work,tr.title].filter(Boolean);return [tr.title,...String(tr.artist||'').split(/,|&| feat\.? | ft\.? /i).map(x=>x.trim()).filter(Boolean)];}
function labelTrack(tr){return tr.work||tr.title;}
function subTrack(tr){return tr.work?tr.title:tr.artist;}
/* ce que la réponse tapée trouve : {tr, part} ; part 'title' ou 'artist' quand il faut les deux et qu'un seul y est, sinon 'all' */
function guessTrack(v,tracks){
  for(const tr of tracks){
    if(tr.find!=='title_artist'){if(targetsOf(tr).some(t=>found(v,t)))return {tr,part:'all'};continue;}
    const arts=String(tr.artist||'').split(/,|&| feat\.? | ft\.? /i).map(x=>x.trim()).filter(Boolean);
    const t=found(v,tr.title),a=arts.some(x=>found(v,x));
    if(t&&a)return {tr,part:'all'};if(t)return {tr,part:'title'};if(a)return {tr,part:'artist'};
    if(arts.some(x=>matchOne(v,tr.title+' '+x)||matchOne(v,x+' '+tr.title)))return {tr,part:'all'};
  }
  return null;
}
function findTrack(answer,tracks){return tracks.find(tr=>targetsOf(tr).some(t=>matchOne(answer,t)))||null;}
/* qui a trouvé quoi : { idMorceau: {team, t (premier), also:[équipes arrivées dans les RACE_GRACE ms]} } */
// un score, avec la virgule (7,5)
// blind test et Mixed : le thème change par rapport à la musique d'avant (on l'annonce « Nouveau thème »)
function themeChanged(s){const st=s.steps[s.step],p=s.steps[s.step-1];return !!(st&&p&&p.kind===st.kind&&p.item&&st.item&&p.item.theme&&p.item.theme!==st.item.theme);}
function fmtPts(n){return String(Math.round((n||0)*10)/10).replace('.',',');}
function raceOwners(answers){
  const all={};for(const a of answers)for(const f of ((a.answer&&a.answer.found)||[]))(all[f.id]=all[f.id]||[]).push({team:a.team_id,t:f.t});
  const own={};for(const [id,l] of Object.entries(all)){l.sort((x,y)=>x.t-y.t);own[id]={team:l[0].team,t:l[0].t,also:l.slice(1).filter(x=>x.t-l[0].t<=RACE_GRACE&&x.team!==l[0].team).map(x=>x.team)};}
  return own;
}

/* tire les manches du programme */
/* une manche = un jeu, plusieurs questions de suite (GAMES[k].perRound, 5 par défaut).
   Chaque étape porte r (numéro de manche), q (numéro de question dans la manche) et n (questions dans la manche).
   L'écran du jeu (« Commencer le chrono ») n'apparaît qu'à la 1re question ; ensuite « Suivant » de toutes les équipes enchaîne. */
/* programme : count = {jeu: nombre de manches}, per = questions par manche (les jeux longs, Mixed et La liste, 3 au plus).
   Anciennes parties : games (liste) + total (nombre de manches réparties). */
function progCounts(p){if(p&&p.count)return p.count;const c={};((p&&p.games)||[]).forEach(k=>c[k]=1);return c;}
// le même nombre de manches pour tous les jeux : celui choisi à la création de la partie
function perOf(p,k){return (p&&p.per)||5;}
/* questions jouées dans les parties des 7 derniers jours : {clé: date}. Clé : jeu:id, et son:id pour chaque morceau */
async function playedRecently(){
  const since=new Date(Date.now()-7*864e5).toISOString();
  const {data}=await db.from('mix_sessions').select('created_at,steps').gte('created_at',since).not('steps','is',null);
  const P={};
  for(const s of data||[]){const t=new Date(s.created_at).getTime();
    for(const st of s.steps||[]){const it=(st&&st.item)||{};
      const keys=[st.kind+':'+it.id,...(it.tracks||[]).map(x=>'son:'+x.id),...(it.track?['son:'+it.track.id]:[])];
      keys.forEach(k=>{if(!(P[k]>t))P[k]=t;});}}
  return P;}
// quand une question a été jouée (0 : jamais) ; les manches du Mixed sont refaites à chaque fois, on regarde leurs morceaux
function playedAt(k,x,P){return Math.max(k==='mixed'?0:(P[k+':'+x.id]||0),...(x.tracks||[]).map(t=>P['son:'+t.id]||0),x.track?(P['son:'+x.track.id]||0):0);}
// les jamais jouées d'abord (dans le désordre), puis les plus anciennes
function freshFirst(list,at){return list.map(x=>[x,at(x)]).sort((a,b)=>a[1]-b[1]).map(a=>a[0]);}

async function buildSteps(program){
  const counts=progCounts(program),pools={};
  // une nouvelle partie évite les questions des parties récentes (on peut rejouer avec les mêmes personnes)
  const P=await playedRecently().catch(()=>({}));
  for(const k of Object.keys(counts).filter(k=>GAMES[k]&&counts[k]>0))pools[k]=freshFirst(shuffle(await GAMES[k].load(P)),x=>playedAt(k,x,P));
  // un jeu encore sans contenu est ignoré
  const kinds=Object.keys(pools).filter(k=>pools[k].length);
  if(!kinds.length)return [];
  // ordre des manches : chaque jeu autant de fois que demandé, mélangé, sans deux fois le même jeu de suite si possible
  let order=[];
  if(program.count){const bag=[];kinds.forEach(k=>{for(let i=0;i<counts[k];i++)bag.push(k);});
    for(let t=0;t<30;t++){order=shuffle([...bag]);if(order.every((k,i)=>i===0||order[i-1]!==k))break;}}
  else{const total=program.total||5;let bag=[];while(order.length<total){if(!bag.length){bag=shuffle([...kinds]);if(bag.length>1&&bag[0]===order[order.length-1])bag.push(bag.shift());}order.push(bag.shift());}}
  const perRound=k=>perOf(program,k);
  const used={},steps=[];
  order.forEach((k,r)=>{used[k]=used[k]||0;let items=pools[k].slice(used[k],used[k]+perRound(k));
    if(items.length<perRound(k)){used[k]=0;items=shuffle([...pools[k]]).slice(0,perRound(k));}
    used[k]+=items.length;items.forEach((item,q)=>steps.push({kind:k,item,r,q,n:items.length}));});
  return steps;
}
// où on en est : manche r / R, question q / n (les anciennes parties : une question par manche)
function roundOf(s){const st=s.steps[s.step]||{};if(st.r==null)return {r:s.step,R:s.steps.length,q:0,n:1};const last=s.steps[s.steps.length-1];return {r:st.r,R:last.r+1,q:st.q,n:st.n};}
// vocabulaire : un « jeu » (Jeu 3 / 12, en haut) se joue en plusieurs « manches » (Manche 2 / 5)
function gameLabel(s){const o=roundOf(s);return `Jeu ${o.r+1} / ${o.R}`;}
function roundLabel(s){const o=roundOf(s);return `Manche ${o.q+1} / ${o.n}`;}
/* « Suivant » après la réponse : chaque équipe confirme (nx:true dans sa réponse) ; quand toutes l'ont fait, on passe */
function nextCount(st){return st.teams.filter(t=>{const a=st.answers.find(x=>x.team_id===t.id);return a&&a.answer&&a.answer.nx;}).length;}
function allNext(st){return st.teams.length>0&&nextCount(st)>=st.teams.length;}
async function setNext(st,teamId){
  const a=st.answers.find(x=>x.team_id===teamId);
  await db.from('mix_answers').upsert({session_id:st.s.id,team_id:teamId,step:st.s.step,answer:{...((a&&a.answer)||{}),nx:true}},{onConflict:'session_id,team_id,step'});
}

/* calcule le résultat d'une manche à partir des réponses */
function computeResult(step,answers,teams){
  const g=GAMES[step.kind],res={answers:{},winners:[]};
  answers.forEach(a=>{res.answers[a.team_id]=a.answer;});
  if(g.type==='race'){
    const own=raceOwners(answers),pts={};Object.values(own).forEach(o=>{pts[o.team]=(pts[o.team]||0)+1;o.also.forEach(x=>{pts[x]=(pts[x]||0)+0.5;});});
    res.owners=own;res.points=pts;res.winners=Object.keys(pts).map(Number);
    return res;
  }
  if(g.type==='find'){
    const ok=answers.filter(a=>a.answer&&a.answer.v!=null&&a.answer.t).sort((x,y)=>x.answer.t-y.answer.t),pts={};
    if(ok.length){pts[ok[0].team_id]=1;res.winners=[ok[0].team_id];}res.points=pts;return res;
  }
  if(g.type==='blind'){
    const got=blindGot(answers),pts={};Object.values(got).forEach(o=>{pts[o.team]=(pts[o.team]||0)+1;});
    res.got=got;res.points=pts;res.winners=Object.keys(pts).map(Number);return res;
  }
  if(g.type==='rank'){
    const n=a=>rankGood(step.item,a.answer&&a.answer.v),best=Math.max(0,...answers.map(n));
    res.winners=best>0?answers.filter(a=>n(a)===best).map(a=>a.team_id):[];return res;
  }
  if(g.type==='list'){
    const n=a=>((a.answer&&a.answer.list)||[]).length,best=Math.max(0,...answers.map(n));
    res.winners=best>0?answers.filter(a=>n(a)===best).map(a=>a.team_id):[];return res;
  }
  if(g.type==='pick'){res.winners=answers.filter(a=>a.answer&&a.answer.v===step.item.answer).map(a=>a.team_id);return res;}
  if(g.type==='closest'){
    const ok=answers.filter(a=>a.answer!=null&&a.answer.v!=null&&!isNaN(a.answer.v));
    // 2 points pour la plus proche, 1 pour la deuxième, 0 ensuite ; à égalité, même place (deux premières : 2 chacune, la suivante est 3e)
    if(ok.length){const d=a=>Math.abs(Number(a.answer.v)-step.item.answer),pts={};
      ok.forEach(a=>{const place=1+ok.filter(b=>d(b)<d(a)).length,p=place===1?2:place===2?1:0;if(p)pts[a.team_id]=p;});
      res.points=pts;res.winners=Object.keys(pts).map(Number);}
  }
  return res;
}

async function loadState(code){
  const {data:s}=await db.from('mix_sessions').select('*').eq('code',code).maybeSingle();
  if(!s)return null;
  const [{data:t},ra]=await Promise.all([db.from('mix_teams').select('*').eq('session_id',s.id).order('created_at').order('id'),
    s.status==='playing'?db.from('mix_answers').select('*').eq('session_id',s.id).eq('step',s.step):Promise.resolve({data:[]})]);
  const answers=ra.data||[];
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
  // dans une manche, la question suivante démarre tout de suite ; une nouvelle manche commence par l'écran du jeu
  const nx=s.steps[n],cont=nx.r!=null&&nx.q>0;
  await db.from('mix_sessions').update({step:n,phase:cont?'play':'intro',result:null,ends_at:cont?new Date(Date.now()+stepSeconds(nx)*1000).toISOString():null}).eq('id',s.id).eq('step',s.step).eq('phase','reveal');
}
/* « Commencer le chrono » : chaque équipe confirme qu'elle est prête (go:true dans sa réponse de la manche) ;
   quand toutes le sont, le chrono démarre. */
function goCount(st){return st.teams.filter(t=>{const a=st.answers.find(x=>x.team_id===t.id);return a&&a.answer&&a.answer.go;}).length;}
function allGo(st){return st.teams.length>0&&goCount(st)>=st.teams.length;}
async function setGo(st,teamId){
  const a=st.answers.find(x=>x.team_id===teamId);
  await db.from('mix_answers').upsert({session_id:st.s.id,team_id:teamId,step:st.s.step,answer:{...((a&&a.answer)||{}),go:true}},{onConflict:'session_id,team_id,step'});
}
// la question, la saisie et le chrono démarrent (une seule fois, même si plusieurs téléphones le demandent en même temps)
async function startStep(st){
  const s=st.s;if(s.phase!=='intro'&&s.phase!=='question')return;
  await db.from('mix_sessions').update({phase:'play',ends_at:new Date(Date.now()+stepSeconds(s.steps[s.step])*1000).toISOString()}).eq('id',s.id).eq('step',s.step).eq('phase',s.phase);
}
/* la manche est-elle finie ? (chrono, ou tout le monde a répondu, ou tous les sons trouvés) */
function stepDone(st){
  const s=st.s,step=s.steps[s.step];if(!step)return false;
  // fin du chrono : on attend END_GRACE de plus, pour que les réponses envoyées à la dernière seconde soient enregistrées
  if(buzzOf(s))return false;
  if(s.ends_at&&Date.now()>new Date(s.ends_at).getTime()+END_GRACE)return true;
  // le zoom : la manche s'arrête dès qu'une équipe a trouvé
  if(GAMES[step.kind].type==='find'&&st.answers.some(a=>a.answer&&a.answer.v!=null&&a.answer.t))return true;
  // tous les sons trouvés, et le délai de 5 s du dernier écoulé
  // toutes les équipes ont abandonné (« Abandonner » : on peut continuer à jouer, mais si tout le monde abandonne, la manche passe)
  const ans=id=>{const a=st.answers.find(x=>x.team_id===id);return a&&a.answer;};
  if(st.teams.length&&st.teams.every(t=>ans(t.id)&&ans(t.id).giveup))return true;
  if(GAMES[step.kind].type==='blind'&&step.item.parts.every(p=>blindGot(st.answers)[p]))return true;
  if(GAMES[step.kind].type==='list')return st.teams.every(t=>{const a=ans(t.id);return a&&(a.giveup||(a.list||[]).length>=step.item.items.length);});
  if(GAMES[step.kind].type==='race'){const o=Object.values(raceOwners(st.answers));return o.length>=step.item.tracks.length&&o.every(x=>Date.now()-x.t>RACE_GRACE);}
  return st.teams.every(t=>{const a=ans(t.id);return a&&(a.v!=null||a.giveup);});
}
/* Le zoom au buzzer : une équipe buzze, l'image et le chrono s'arrêtent pour tout le monde (result.buzz = {team, t, left}),
   elle a BUZZ_MS pour écrire. Erreur ou temps écoulé : son équipe est bloquée BUZZ_LOCK (lock dans sa réponse), l'image repart. */
const BUZZ_MS=10000,BUZZ_LOCK=10000;
function buzzMs(s){const st=s&&s.steps&&s.steps[s.step];return (st&&GAMES[st.kind].buzzMs)||BUZZ_MS;}
function buzzLock(s){const st=s&&s.steps&&s.steps[s.step];return (st&&GAMES[st.kind].buzzLock)||BUZZ_LOCK;}
function buzzOf(s){return s&&s.phase==='play'&&s.result&&s.result.buzz||null;}
function msLeft(s){if(!s)return 0;const b=buzzOf(s);if(b)return b.left;return s.ends_at?Math.max(0,new Date(s.ends_at).getTime()-Date.now()):0;}
function secondsLeft(s){return Math.ceil(msLeft(s)/1000);}
async function buzzStart(st,teamId){
  const s=st.s;if(buzzOf(s)||!s.ends_at)return false;const left=new Date(s.ends_at).getTime()-Date.now();if(left<=500)return false;
  const {data}=await db.from('mix_sessions').update({result:{buzz:{team:teamId,t:Date.now(),left}}}).eq('id',s.id).eq('step',s.step).eq('phase','play').is('result',null).select('id');
  return !!(data&&data.length);
}
async function buzzEnd(st,ok){
  const s=st.s,b=buzzOf(s);if(!b)return;
  if(!ok){const a=st.answers.find(x=>x.team_id===b.team);
    await db.from('mix_answers').upsert({session_id:s.id,team_id:b.team,step:s.step,answer:{...((a&&a.answer)||{}),lock:Date.now()+buzzLock(s)}},{onConflict:'session_id,team_id,step'});}
  await db.from('mix_sessions').update({result:null,ends_at:new Date(Date.now()+b.left).toISOString()}).eq('id',s.id).eq('step',s.step).eq('phase','play').eq('result->buzz->>t',String(b.t));
}
// filet de sécurité (n'importe quel écran) : un buzz sans réponse est clos un peu après ses 10 secondes
async function buzzWatch(st){const b=buzzOf(st.s);if(b&&Date.now()>b.t+buzzMs(st.s)+2500){await buzzEnd(st,false);return true;}return false;}
// décomptes affichés : tout élément [data-until] montre les secondes restantes
setInterval(()=>{document.querySelectorAll('[data-until]').forEach(e=>{e.textContent=Math.max(0,Math.ceil((Number(e.dataset.until)-Date.now())/1000))+' s';});},200);
// Le podium : nombre d'éléments au bon rang
function rankGood(item,v){return Array.isArray(v)?v.filter((x,i)=>item.order[i]===x).length:0;}
function answerText(step,ans){if(step.item.order&&step.item.items){const n=rankGood(step.item,ans&&ans.v);return ans&&Array.isArray(ans.v)?n+' / '+step.item.items.length+' bien placé'+(n>1?'s':''):'Rien';}if(step.item.parts&&step.item.track){const n=Object.keys((ans&&ans.parts)||{}).length;return n?n+' trouvé'+(n>1?'s':''):'Rien';}if(step.item.list){const n=((ans&&ans.list)||[]).length;return n+' trouvé'+(n>1?'s':'');}if(ans&&ans.v==null&&ans.giveup)return 'Abandon';if(step.item.map)return ans&&ans.v!=null?fmtNum(Math.round(ans.v))+' km':'-';if(step.item.zoom)return ans&&ans.v!=null?String(ans.v):'Pas trouvé';if(ans&&ans.v!=null&&step.item.year)return String(ans.v);if(!ans||ans.v==null)return '-';if(step.item.choices)return step.item.choices[ans.v]||'-';return fmtNum(ans.v)+(step.item.unit?(step.item.unit==='%'?' %':' '+step.item.unit):'');}
function correctText(step){if(step.item.order&&step.item.items)return step.item.order.map((x,i)=>(i+1)+'. '+step.item.items[x]).join('  ');if(step.item.parts&&step.item.track){const t=step.item.track;return step.item.parts[0]==='work'&&t.work?t.work:t.title+' - '+t.artist;}if(step.item.list)return step.item.items.length+' réponses';if(step.item.map)return step.item.label;if(step.item.zoom)return step.item.answer;if(step.item.year)return String(step.item.answer);if(step.item.choices)return step.item.choices[step.item.answer];return fmtNum(step.item.answer)+(step.item.unit?(step.item.unit==='%'?' %':' '+step.item.unit):'');}

/* La liste : index de l'élément qui correspond à la réponse tapée, -1 sinon */
// la meilleure correspondance gagne : « guinée équatoriale » va à Guinée équatoriale, pas à Guinée
function listScore(v,t){if(!matchOne(v,t))return 0;const a=normTxt(v),b=normTxt(t);if(a===b)return 4;const A=words(v).join(''),T=words(t).join('');if(close(A,T))return 3-lev(A,T)/10;return 1;}
function listMatch(v,item){let best=-1,bs=0;item.items.forEach((arr,i)=>{const sc=Math.max(...arr.map(t=>listScore(v,t)));if(sc>bs){bs=sc;best=i;}});return best;}
/* Le zoom : la réponse tapée correspond-elle ? */
function zoomMatch(v,item){return [item.answer,...(item.alts||[])].some(t=>matchOne(v,t));}
/* Le zoom : grossissement de l'image à l'instant présent (ZOOM_MAX au départ, 1 à la fin du chrono) */
const ZOOM_MAX=8;
function zoomScale(s){const step=s.steps[s.step];if(s.phase!=='play'||!s.ends_at)return s.phase==='reveal'?1:ZOOM_MAX;
  const d=stepSeconds(step)*1000,p=Math.min(1,Math.max(0,1-msLeft(s)/d));
  return 1+(ZOOM_MAX-1)*Math.pow(1-p,2.2);}

/* ── La carte (Leaflet, fond de carte sans noms) ── */
let _borders=null;
function borders(){return _borders||(_borders=fetch('https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@master/geojson/ne_110m_admin_0_boundary_lines_land.geojson').then(r=>r.json()).catch(()=>null));}
function kmBetween(a,b){const R=6371,r=x=>x*Math.PI/180,dLa=r(b.lat-a.lat),dLo=r(b.lng-a.lng);
  const h=Math.sin(dLa/2)**2+Math.cos(r(a.lat))*Math.cos(r(b.lat))*Math.sin(dLo/2)**2;return 2*R*Math.asin(Math.sqrt(h));}
function cssVar(v){const m=/var\((--[^)]+)\)/.exec(v);return m?getComputedStyle(document.documentElement).getPropertyValue(m[1]).trim()||'#888':v;}
function newMap(el,item){
  // limites : on ne peut pas faire sortir la carte du monde en la lançant trop fort
  const m=L.map(el,{zoomControl:false,attributionControl:true,worldCopyJump:true,zoomSnap:.25,minZoom:0,maxBounds:[[-85,-540],[85,540]],maxBoundsViscosity:1});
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

/* ── Sons du Mixed ──
   partie avec télé : joués par l'ordi branché à la télé ; sans télé : par le téléphone de l'équipe qui a créé la partie.
   Un son trouvé est coupé RACE_GRACE ms après. Les lecteurs sont créés à l'avance et « débloqués » au premier toucher
   (sinon les téléphones refusent de lancer un son qui n'est pas déclenché par un toucher). */
const SILENT='data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
const POOL=[];let snd={key:null,list:{}},soundBlocked=false;
function poolEl(i){return POOL[i]||(POOL[i]=new Audio());}
function unlockAudio(){const used=new Set(Object.values(snd.list));for(let i=0;i<MIXED_SOUNDS;i++){const a=poolEl(i);if(a._u||used.has(a))continue;a.src=SILENT;const p=a.play();if(p&&p.then)p.then(()=>{a.pause();a._u=true;}).catch(()=>{});}}
document.addEventListener('click',unlockAudio,true);document.addEventListener('touchend',unlockAudio,true);
function dzJsonp(path){return new Promise((ok,ko)=>{const cb='dz'+Date.now()+Math.floor(Math.random()*1e4),sc=document.createElement('script');window[cb]=d=>{delete window[cb];sc.remove();ok(d);};sc.onerror=()=>{delete window[cb];sc.remove();ko(new Error('Deezer'));};sc.src='https://api.deezer.com'+path+'?output=jsonp&callback='+cb;document.body.appendChild(sc);});}
function stopSounds(){Object.values(snd.list).forEach(a=>{try{a.pause();}catch(e){}});snd={key:null,list:{}};const b=document.getElementById('sound');if(b)b.style.display='none';}
function tryPlay(a){const p=a.play();if(p&&p.catch)p.catch(()=>{soundBlocked=true;const b=document.getElementById('sound');if(b)b.style.display='';});}
function unlockSound(){soundBlocked=false;const b=document.getElementById('sound');if(b)b.style.display='none';Object.values(snd.list).forEach(a=>{if(a._on)tryPlay(a);});}
function syncSounds(enabled){
  const s=ST&&ST.s,step=s&&s.status==='playing'&&s.steps[s.step];
  if(enabled&&step&&GAMES[step.kind].type==='blind'&&s.phase==='play'){
    const key=s.id+'-'+s.step;
    if(snd.key!==key){stopSounds();snd.key=key;const tr=step.item.track;
      (async()=>{try{const d=await dzJsonp('/track/'+tr.dz);if(snd.key!==key||!d.preview)return;const a=poolEl(0);a.src=d.preview;a.loop=true;snd.list[tr.id]=a;if(!buzzOf(ST.s))tryPlay(a);}catch(e){}})();}
    const a=snd.list[step.item.track.id];if(a){if(buzzOf(s)){if(!a.paused)a.pause();}else if(a.paused)tryPlay(a);}
    return;
  }
  if(!enabled||!step||GAMES[step.kind].type!=='race'||s.phase!=='play'){if(snd.key)stopSounds();return;}
  const key=s.id+'-'+s.step;
  if(snd.key!==key){
    stopSounds();snd.key=key;
    step.item.tracks.forEach(async(tr,i)=>{try{const d=await dzJsonp('/track/'+tr.dz);if(snd.key!==key||!d.preview)return;const a=poolEl(i);a.src=d.preview;a.loop=true;a._on=true;snd.list[tr.id]=a;tryPlay(a);}catch(e){}});
  }
  const own=raceOwners(ST.answers);
  for(const [id,a] of Object.entries(snd.list)){const o=own[id];if(o&&a._on&&Date.now()-o.t>RACE_GRACE){a._on=false;a.pause();}}
}
