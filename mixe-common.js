/* Le Mixé : code partagé entre le téléphone (mixe.html) et l'écran TV (mixe-tv.html).
   Tables :
   - mix_sessions : code, status ('lobby' équipes | 'players' vérif des joueurs | 'playing' | 'done'), host_team (équipe qui règle le programme),
     program {games:[clés des jeux cochés], total:nombre de manches} : le jeu répartit les manches et les mélange, chaque manche dure ROUND_SECONDS, steps [{kind, item}] (tirés au lancement),
     step (manche en cours), phase ('play' | 'reveal'), ends_at (fin du chrono), result (réponses, gagnants)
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
const GAMES={
  prix:{name:'Le juste prix',type:'closest',
    async load(){const {data}=await db.from('jp_items').select('id,question,price,storage_path,image_url').or('storage_path.is.null,storage_path.neq.%');
      return (data||[]).filter(r=>r.price!=null).map(r=>({id:r.id,q:r.question,answer:Number(r.price),unit:r.storage_path||'',image:r.image_url||null}));}},
  baro:{name:'Le baromètre',type:'closest',
    async load(){const {data}=await db.from('jp_items').select('id,question,price,image_url').eq('storage_path','%');
      return (data||[]).filter(r=>r.price!=null).map(r=>({id:r.id,q:r.question,answer:Number(r.price),unit:'%',image:r.image_url||null,max:100}));}},
  /* type 'race' : plusieurs sons en même temps sur la télé. La première équipe qui trouve un son marque 2 points ;
     le son joue encore RACE_GRACE ms, et chaque autre équipe qui le trouve pendant ce temps marque 1 point. */
  mixed:{name:'Le Mixed',type:'race',seconds:120,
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
const MIXED_SOUNDS=4, RACE_GRACE=5000;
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
function targetsOf(tr){if(tr.work)return [tr.work];return [tr.title,...String(tr.artist||'').split(/,|&| feat\.? | ft\.? /i).map(x=>x.trim()).filter(Boolean)];}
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
  const kinds=(program.games||[]).filter(k=>GAMES[k]),total=program.total||10;
  if(!kinds.length)return [];
  const pools={};for(const k of kinds)pools[k]=shuffle(await GAMES[k].load());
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
  await db.from('mix_sessions').update({step:n,phase:'play',result:null,ends_at:new Date(Date.now()+stepSeconds(s.steps[n])*1000).toISOString()}).eq('id',s.id).eq('step',s.step).eq('phase','reveal');
}
/* la manche est-elle finie ? (chrono, ou tout le monde a répondu, ou tous les sons trouvés) */
function stepDone(st){
  const s=st.s,step=s.steps[s.step];if(!step)return false;
  if(s.ends_at&&secondsLeft(s)===0)return true;
  // tous les sons trouvés, et le délai de 5 s du dernier écoulé
  if(GAMES[step.kind].type==='race'){const o=Object.values(raceOwners(st.answers));return o.length>=step.item.tracks.length&&o.every(x=>Date.now()-x.t>RACE_GRACE);}
  return st.answers.length>=st.teams.length;
}
function secondsLeft(s){return s&&s.ends_at?Math.max(0,Math.ceil((new Date(s.ends_at).getTime()-Date.now())/1000)):0;}
function answerText(step,ans){if(!ans||ans.v==null)return '-';return fmtNum(ans.v)+(step.item.unit?(step.item.unit==='%'?' %':' '+step.item.unit):'');}
function correctText(step){return fmtNum(step.item.answer)+(step.item.unit?(step.item.unit==='%'?' %':' '+step.item.unit):'');}
