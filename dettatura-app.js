'use strict';
const byId = id => document.getElementById(id);
const start = byId('start'), stop = byId('stop'), field = byId('output'), prefs = byId('prefs');
const lang = byId('lang'), cont = byId('continuous'), punct = byId('punct');
const status = byId('status'), awake = byId('awake'), feedback = byId('feedback');
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const commands = [
 ['punto e virgola',';'], ['punto e a capo','.\n'], ['punto interrogativo','?'], ['punto esclamativo','!'],
 ['nuovo paragrafo','\n\n'], ['due punti',':'], ['a capo','\n'], ['virgola',','], ['punto','.']
];
const commandMap = new Map(commands);
const commandTerms = commands.map(([term])=>term.replaceAll(' ','\\s+')).join('|');
const commandRx = new RegExp('(^|[^\\p{L}\\p{N}’\u0027])(?:(letterale)\\s+)?(?:segno\\s+)?(' + commandTerms + ')(?=$|[^\\p{L}\\p{N}’\u0027])','giu');
let wanted=false, current=null, restart=0, stopping=false, lock=null, pendingLock=null, epoch=0;
let seed='', raw='', commandMode=false;
let retries=0;

function read(key,fallback){try{return localStorage.getItem(key)??fallback}catch{return fallback}}
function write(key,value){try{localStorage.setItem(key,value)}catch{}}
const theme=byId('theme');
function applyTheme(mode){
 document.documentElement.dataset.theme=mode;
 theme.setAttribute('aria-pressed',String(mode==='dark'));
 document.querySelector('meta[name=theme-color]').content=mode==='dark'?'#102238':'#14263d';
}
if(theme){
 applyTheme(document.documentElement.dataset.theme||'light');
 theme.onclick=()=>{
  const mode=document.documentElement.dataset.theme==='dark'?'light':'dark';
  write('dettatura_theme',mode);applyTheme(mode);
 };
}
const savedLang=read('sr_lang','it-IT');
if ([...lang.options].some(o=>o.value===savedLang)) lang.value=savedLang;
cont.checked=read('sr_cont','1')==='1';
punct.checked=read('dettatura_punct','1')==='1';
function updatePunct(){punct.disabled=lang.value!=='it-IT'}
updatePunct();
lang.onchange=()=>{write('sr_lang',lang.value);updatePunct()};
cont.onchange=()=>write('sr_cont',cont.checked?'1':'0');
punct.onchange=()=>write('dettatura_punct',punct.checked?'1':'0');
function announce(text,live=false){status.textContent=text;status.dataset.active=String(live)}
function updateUi(){
 start.disabled=!Recognition||wanted||stopping||!!current; stop.disabled=!wanted;
 prefs.disabled=wanted||stopping; field.readOnly=wanted||stopping;
 byId('clear').disabled=wanted||stopping;
}
function count(){
 const n=(field.value.match(/[\p{L}\p{N}]+(?:[’'-][\p{L}\p{N}]+)*/gu)||[]).length;
 byId('count').textContent=n+(n===1?' parola':' parole');
}
field.oninput=count;

function transform(input,enabled){
 let text=input.trim();
 if(enabled) text=text.replace(commandRx,(match,left,literal,term,at,source)=>{
  const key=term.toLocaleLowerCase('it').replace(/\s+/g,' ');
  if(literal) return left+term;
  const explicit=/\bsegno\s+/iu.test(match.slice(left.length));
  if(!explicit&&((key==='punto'&&/^(?:\s*[,]?\s*)(?:di vista|di partenza|di arrivo|fermo|debole|forte|critico)\b/i.test(source.slice(at+match.length)))||
    (key==='virgola'&&/\d\s*$/u.test(source.slice(0,at+left.length))&&/^\s*\d/u.test(source.slice(at+match.length))))) return match;
  const mark=commandMap.get(key);
  if(mark==='.'&&/^(?:\s*\.)/.test(source.slice(at+match.length)))return left;
  if(mark==='\n'||mark==='\n\n')return left.trimEnd()+mark;
  if(source.slice(at+match.length).startsWith(mark))return left;
  return left.trimEnd()+mark;
 });
 return text.replace(/[ \t]+([,.;:!?])/g,'$1').replace(/[ \t]*\n[ \t]*/g,'\n')
  .replace(/([.!?][ \t]+|\n+)(\p{Ll})/gu,(_,a,b)=>a+b.toLocaleUpperCase('it'))
  .replace(/^(\p{Ll})/u,x=>x.toLocaleUpperCase('it'));
}
function combined(base,dictated){
 if(!dictated)return base;
 if(!base)return dictated;
 return base+(/[\s]$/u.test(base)||/^[,.;:!?\n]/u.test(dictated)?'':' ')+dictated;
}
function render(){
 field.value=combined(seed,transform(raw,commandMode));
 field.scrollTop=field.scrollHeight;count();
}
async function releaseScreen(){
 const held=lock;lock=null;pendingLock=null;
 if(held) await held.release().catch(()=>{});
}
function screenState(){awake.textContent='A dettatura ferma, lo schermo segue il timeout normale.'}
async function keepScreen(){
 if(!wanted||document.hidden||lock||pendingLock)return;
 if(!navigator.wakeLock?.request){awake.textContent='Questo browser non può tenere acceso lo schermo.';return}
 const ticket={epoch};pendingLock=ticket;
 try {
  const held=await navigator.wakeLock.request('screen');
  if(!wanted||document.hidden||ticket.epoch!==epoch||pendingLock!==ticket){await held.release().catch(()=>{});return}
  lock=held;awake.textContent='Schermo mantenuto acceso durante la dettatura.';
  held.addEventListener('release',()=>{if(lock!==held)return;lock=null;if(wanted){awake.textContent='Schermo non bloccato: può spegnersi secondo le impostazioni del dispositivo.'}}, {once:true});
 } catch {
  if(wanted&&pendingLock===ticket)awake.textContent='Il dispositivo non ha consentito di mantenere acceso lo schermo.';
 } finally {if(pendingLock===ticket)pendingLock=null}
}
function endIntent(text){
 wanted=false;epoch++;clearTimeout(restart);restart=0;releaseScreen();screenState();updateUi();announce(text);
}
function endSession(){
 if(!wanted)return;
 const r=current;stopping=!!r;
 endIntent(stopping?'Chiusura della dettatura…':'Dettatura ferma.');
 if(!r)return;
 const done=()=>{if(current!==r)return;current=null;stopping=false;try{r.abort()}catch{}updateUi();announce('Dettatura ferma.')};
 try{r.stop();setTimeout(done,2000)}catch{done()}
}
function beginRecognition(){
 if(!wanted||current||document.hidden)return;
 const r=new Recognition();current=r;
 r.lang=lang.value;r.continuous=cont.checked;r.interimResults=false;r.maxAlternatives=1;
 const finalized=new Set();
 r.onstart=()=>{if(current===r&&wanted){retries=0;announce('In ascolto…',true)}};
 r.onresult=event=>{
  if(current!==r||(!wanted&&!stopping))return;
  let chunks=[];
  for(let i=event.resultIndex;i<event.results.length;i++){
   const result=event.results[i];
   if(result.isFinal&&!finalized.has(i)){
    finalized.add(i);
    const s=result[0]?.transcript?.trim();
    if(s)chunks.push(s);
   }
  }
  if(chunks.length){raw+=(raw?' ':'')+chunks.join(' ');render()}
 };
 r.onerror=event=>{
  if(current!==r||!wanted)return;
  if(event.error==='no-speech'){announce('In attesa di voce…',true);return}
  if(event.error==='aborted'&&document.hidden)return;
  const reasons={'not-allowed':'Microfono non autorizzato. Controlla i permessi del sito.','service-not-allowed':'Riconoscimento bloccato dal browser. Prova aprendo il sito in Chrome.','audio-capture':'Microfono non disponibile.','network':'Servizio vocale non raggiungibile. Controlla la connessione.','language-not-supported':'Lingua non disponibile su questo dispositivo.'};
  const endedMessage=reasons[event.error]||'Riconoscimento interrotto. Premi Avvia per riprovare.';
  endIntent(endedMessage);
 };
 r.onend=()=>{
  if(current!==r)return;
  current=null;
  if(stopping){stopping=false;updateUi();announce('Dettatura ferma.');return}
  if(!wanted){updateUi();return}
  if(!cont.checked){endIntent('Dettatura terminata.');return}
  if(document.hidden){announce('In pausa finché non torni alla pagina.');return}
  announce('Ripresa dell’ascolto…',true);
  if(++retries>5){endIntent('Non riesco a riattivare il microfono. Premi Avvia per riprovare.');return}
  restart=setTimeout(beginRecognition,350);
 };
 try{r.start()}catch{current=null;endIntent('Impossibile avviare il riconoscimento. Riprova.')}
}
start.onclick=()=>{
 if(!Recognition||wanted||stopping)return;
 seed=field.value;raw='';commandMode=lang.value==='it-IT'&&punct.checked;
 wanted=true;epoch++;retries=0;
 updateUi();announce('Apertura del microfono…',true);
 keepScreen();beginRecognition();
};
stop.onclick=endSession;
document.addEventListener('visibilitychange',()=>{
 if(!wanted)return;
 if(document.hidden){clearTimeout(restart);restart=0;releaseScreen();awake.textContent='Pagina non visibile: schermo non bloccato.';return}
 keepScreen();if(!current)beginRecognition();
});
window.addEventListener('pagehide',()=>{
 const r=current;current=null;stopping=false;
 if(wanted)endIntent('Dettatura ferma.');else{updateUi();announce('Dettatura ferma.')}
 if(r){try{r.abort()}catch{}}
});
byId('copy').onclick=async()=>{
 if(!field.value.trim()){feedback.textContent='Non c’è testo da copiare.';return}
 try{await navigator.clipboard.writeText(field.value);feedback.textContent='Copiato.'}
 catch{field.focus();field.select();feedback.textContent='Testo selezionato: usa il comando Copia del dispositivo.'}
};
byId('save').onclick=()=>{
 if(!field.value.trim()){feedback.textContent='Non c’è testo da salvare.';return}
 const a=document.createElement('a');const url=URL.createObjectURL(new Blob([field.value],{type:'text/plain;charset=utf-8'}));
 a.href=url;a.download='dettatura-'+new Date().toISOString().slice(0,10)+'.txt';
 document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),4000);
 feedback.textContent='Scaricamento avviato.';
};
byId('clear').onclick=()=>{if(field.value&&confirm('Cancellare tutta la trascrizione?')){field.value='';count();feedback.textContent='Testo cancellato.';field.focus()}};
if(!Recognition)announce('Dettatura non disponibile in questo browser. Prova con Chrome; qui puoi comunque scrivere.');
updateUi();count();
if('serviceWorker' in navigator&&isSecureContext&&/^https?:$/.test(location.protocol)){
 window.addEventListener('load',()=>navigator.serviceWorker.register('./dettatura-sw.js').catch(e=>console.warn('Modalità offline non disponibile.',e)));
}
