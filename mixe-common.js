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
};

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
  if(g.type==='closest'){
    const ok=answers.filter(a=>a.answer!=null&&a.answer.v!=null&&!isNaN(a.answer.v));
    if(ok.length){const d=a=>Math.abs(Number(a.answer.v)-step.item.answer);const best=Math.min(...ok.map(d));res.winners=ok.filter(a=>d(a)===best).map(a=>a.team_id);}
  }
  return res;
}

async function loadState(code){
  const {data:s}=await db.from('mix_sessions').select('*').eq('code',code).maybeSingle();
  if(!s)return null;
  const {data:t}=await db.from('mix_teams').select('*').eq('session_id',s.id).order('created_at');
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
  for(const id of result.winners){const t=st.teams.find(x=>x.id===id);if(t)await db.from('mix_teams').update({score:(t.score||0)+1}).eq('id',id);}
}
async function nextStep(st){
  const s=st.s,n=s.step+1;
  if(n>=s.steps.length){await db.from('mix_sessions').update({status:'done'}).eq('id',s.id).eq('step',s.step);return;}
  await db.from('mix_sessions').update({step:n,phase:'play',result:null,ends_at:new Date(Date.now()+ROUND_SECONDS*1000).toISOString()}).eq('id',s.id).eq('step',s.step).eq('phase','reveal');
}
function secondsLeft(s){return s&&s.ends_at?Math.max(0,Math.ceil((new Date(s.ends_at).getTime()-Date.now())/1000)):0;}
function answerText(step,ans){if(!ans||ans.v==null)return '-';return fmtNum(ans.v)+(step.item.unit?(step.item.unit==='%'?' %':' '+step.item.unit):'');}
function correctText(step){return fmtNum(step.item.answer)+(step.item.unit?(step.item.unit==='%'?' %':' '+step.item.unit):'');}
