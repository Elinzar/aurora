import { mdToHtml, renderStreamingProse } from '../prose.js';
import { newConversation } from '../chat-history.js';
import { P, setAccountName } from '../../app/prefs.js';
import { revealEnd } from '../stream-reveal.js';
import { layoutMessage } from '../message-layout.js';
import { ask, clearMemory, configure, config, load, loadThread, restore, stop, CHATGPT_MODEL } from './agent.js';
import { planGranted, SCOPE_IDENTITY } from './oauth.js';
import { host } from './bridge.js';
import { push, say } from '../places.js';
import { currentGuide, resetGuide } from '../guide-block.js';
import { esc, set } from '../../dom/writer.js';
import { $ } from '../../util/dom.js';
import { busy as pillBusy } from '../../app/console.js';
import { record as recordUsage, summary as usageSummary } from '../usage.js';
import { actionStatus } from './action-status.js';

/** @type {any} */
let SESSION = null;
let SESSION_ERROR = '';
let authError = '';
async function sessionAction(action, args = {}){
  const result = await host('chatgpt_' + action, args);
  authError = result?.ok ? '' : result?.reason_es || result?.reason || '';
  if(result && Object.hasOwn(result, 'auth')){
    SESSION = result.auth;
    setAccountName(SESSION?.authenticated ? SESSION.account?.name : '');
    configure({ provider:SESSION?.authenticated ? 'chatgpt' : '', model:config().model || CHATGPT_MODEL });
    syncConnect();
    /* Quien más necesita saber que la sesión cambió —la bienvenida, por
       ejemplo— lo escucha acá. Una sola notificación, un solo lugar. */
    window.dispatchEvent(new CustomEvent('av:session', { detail: SESSION }));
  }
  return result;
}
const auth = {
  login:options => sessionAction('login', options),
  load:async () => (await sessionAction('status')).auth,
  live:async () => { const result = await sessionAction('live'); return result?.ok ? result.auth : null; },
  logout:() => sessionAction('logout'),
  error:() => authError,
};
/** La sesión, leída de la fuente. La bienvenida decide con esto. */
async function sessionState(){ return auth.load(); }
async function signIn(options = {}){ return auth.login(options); }
async function liveSession(){ const record = await auth.live(); SESSION_ERROR = auth.error(); return record; }
async function signOut(){
  const result = await auth.logout();
  push('msg--sys', 'Sistema', esc(result.note || 'Cerré la sesión de ChatGPT.'));
  syncConnect(); return result;
}
function htmlToNode(html){
  const doc = new DOMParser().parseFromString('<body>' + html + '</body>', 'text/html');
  const frag = document.createDocumentFragment();
  for(const node of Array.from(doc.body.childNodes)) frag.appendChild(document.importNode(node, true));
  return frag;
}
function syncConnect(){
  const box = $('#ask-connect'); if(!box) return;
  const on = !!SESSION?.authenticated && planGranted(SESSION.scope);
  box.dataset.on = on ? 'true' : 'false';
  const button = $('#ask-chatgpt', box); if(button) button.hidden = on;
  const who = $('#ask-who', box); if(who) who.hidden = !on;
  const label = $('#ask-who-name', box); if(label) label.textContent = SESSION?.account?.email || 'ChatGPT';
}
function connectMarkup(){
  return '<div class="askc" id="ask-connect" data-on="false">' +
    '<button class="chatgpt" type="button" id="ask-chatgpt"><span>Continuar con ChatGPT</span></button>' +
    '<span class="askc__who" id="ask-who" hidden><span id="ask-who-kind">ChatGPT</span> · <b id="ask-who-name"></b>' +
    '<a class="link askc__usage" href="https://chatgpt.com/settings/usage" target="_blank" rel="noopener">administrar uso</a>' +
    '<button class="link askc__swap" type="button" id="ask-open-settings-2">cambiar</button></span></div>';
}
async function askConfirm(t, args){
  let preview;
  let memoryMatches=[];
  if(t.name==='manage_memory'){
    if(args.action==='clear') preview=await t.run({action:'list'});
    else if(args.id){
      preview=await t.run({action:'list'});
      memoryMatches=(preview.items||[]).filter(item=>item.id===args.id);
    } else {
      preview=await t.run({action:'search',query:args.query||'',type:args.type||''});
      memoryMatches=preview.items||[];
    }
  } else {
    const previewArgs = { ...args, preview:true };
    preview = await t.run(previewArgs);
  }
  if(stopped) return false;
  if(preview?.ok === false || preview?.verdict === 'no'){ push('msg--sys', 'Validación', esc(preview.reason_es || preview.verdict_es || 'No pude validar el cambio.')); return false; }
  let summary;
  if(t.name==='manage_memory'){
    summary=args.action==='clear' ? `${preview.count||0} recuerdos guardados.` : `${memoryMatches.length} recuerdos seleccionados.`;
  }else if(preview.verdict_es){
    summary=preview.verdict_es;
  }else if(preview.matches!==undefined){
    summary=preview.matches+' movimientos seleccionados.';
  }else{
    summary=(preview.sample?.length||0)+' cambios para revisar.';
  }
  const sample = t.name==='manage_memory'
    ? memoryMatches.slice(0,6).map(item=>esc(item.title + ' · ' + item.content)).join('<br>')
    : (preview.sample || []).slice(0,6).map(item => {
      const row = item.before || item;
      const next = item.after || item;
      const category = item.proposedCategory || next.category || next.cat;
      const current = row.category || row.cat || '';
      const amount = next.amount ?? next.amt;
      const date = typeof row.date === 'number' ? new Date(row.date).toLocaleDateString('es-UY') : row.date;
      return esc([date, row.description || row.desc, amount !== undefined ? String(amount) + ' ' + (next.currency || next.cur || '') : '', category && category !== current ? current + ' → ' + category : category].filter(Boolean).join(' · '));
    }).join('<br>');
  return new Promise(resolve => {
    let detail='Actualizar los movimientos seleccionados.';
    if(t.name==='manage_memory')detail=args.action==='clear'?'Borrar todos los recuerdos persistentes.':'Olvidar los recuerdos seleccionados.';
    else if(t.name==='remove_data')detail=args.scope==='ledger'?'Borrar todo el libro.':'Borrar los movimientos seleccionados.';
    const w = push('msg--sys', 'Confirmación', esc('El agente quiere escribir: ') + detail +
      '<p>' + esc(summary) + '</p>' + (sample ? '<div class="confirm-preview">' + sample + '</div>' : '') + '<div class="msg__act"><button class="link link--acc" type="button" data-ok="1">Sí, hacelo</button>' +
      '<button class="link" type="button" data-no="1">No</button></div>');
    w.dataset.confirmTool = t.name;
    const finish = yes => { window.removeEventListener('av:stop', cancel); resolve(yes); w.remove(); };
    const cancel = () => finish(false);
    window.addEventListener('av:stop', cancel, { once:true });
    w.querySelector('[data-ok]').addEventListener('click', () => finish(true));
    w.querySelector('[data-no]').addEventListener('click', cancel);
  });
}

function failure(res){
  const st = Number(res.status) || 0;
  const raw = String(res.reason_es || res.reason || '');
  const detail = raw.toLocaleLowerCase('es');
  if(res.reason === 'silent'){

    const f = res.failures || [];
    if(f.length){
      return 'No pude completar todos los pasos. Lo que ya se confirmó permanece cargado; volvé a intentarlo para terminar.';
    }
    return 'El modelo se quedó pensando y no devolvió nada. Volvé a preguntar.';
  }
  if(res.reason === 'provider-error'){
    if(st === 401) return 'ChatGPT no aceptó la sesión. Volvé a iniciar sesión.';
    if(st === 403) return 'Esta cuenta no tiene permiso para completar la consulta.';
    if(st === 429) return 'Llegaste al límite de uso de ChatGPT. Volvé a intentar más tarde.';
    if(st >= 500) return 'ChatGPT no está disponible. Volvé a intentar.';
    if(st === 413 || /demasiad[oa] (?:grande|larg[oa])|too large|payload too large|request entity too large|context length|maximum context|input is too long|exceeds? (?:the )?(?:maximum )?(?:context|input|request)/i.test(detail)){
      return 'La consulta supera el tamaño que ChatGPT puede procesar en un solo turno. Intentá enviar menos archivos por vez.';
    }
    if(st === 400) return 'ChatGPT rechazó la consulta. Revisá el modelo seleccionado en Ajustes.';
    return 'No pude completar la consulta con ChatGPT. Revisá la conexión e intentá de nuevo.';
  }
  /* La carga incompleta se cuenta desde el estado real: puede haber filas
     confirmadas o ninguna. La frase fija anterior afirmaba que había
     movimientos en el Registro incluso cuando el libro seguía vacío. */
  if(res.reason === 'incomplete-ingestion'){
    if(typeof res.reason_es === 'string' && res.reason_es.trim()) return res.reason_es;
    const saved = Number(res.savedRows || 0);
    return saved > 0
      ? `La carga quedó incompleta. Guardé ${saved} ${saved === 1 ? 'movimiento' : 'movimientos'}; revisalos en el Registro antes de volver a cargar los archivos.`
      : 'La carga quedó incompleta y no se guardó ningún movimiento. Revisá los archivos antes de volver a cargarlos.';
  }
  if(res.reason === 'no-provider') return 'Conectá ChatGPT desde Ajustes para continuar.';
  if(res.reason === 'unknown-provider') return 'No pude identificar la conexión de ChatGPT. Revisala en Ajustes.';
  if(res.reason === 'session-unavailable') return 'No pude conectar con ChatGPT. Volvé a iniciar sesión desde Ajustes.';
  return 'No pude completar esta solicitud. Intentá de nuevo.';
}

function restoreThread(){
  const rows = loadThread();
  if(!rows.length) return 0;
  restore(rows);
  const log = $('#log');
  if(!log) return rows.length;
  log.replaceChildren();
  for(const r of rows){
    const content=r.role==='user'?esc(r.displayContent||r.content).replace(/\n/g,'<br>'):mdToHtml(r.content);
    push(r.role === 'user' ? 'msg--u' : 'msg--a',
      r.role === 'user' ? 'Vos' : 'Agente',
      content);
  }
  return rows.length;
}

function forgetThread(){
  if(working) stopTurn();
  newConversation();
}

/* El mensaje único de carga, con su barra.
   Vive aparte porque la API de prueba lo emite sin modelo: la prueba mira la
   misma pantalla que la persona, no una copia. */
/* Una sola burbuja por carga, compartida por el render y la API de prueba. */
const attachmentProgressMessages=new Map();
function renderAttachmentProgress(event){
  let label='';

  /* Un solo mensaje para toda la carga. Antes cada archivo abría su
     propia burbuja y la conversación quedaba con una lista de estados
     sueltos; ahora hay una sola, con la barra adentro, y el avance de
     cada etapa la mueve sin saltos. */
  const number=event.fileNumber,total=Math.max(1,Number(event.totalFiles)||1),count=event.acceptedCount||0;
  const stage=event.failed||event.complete?1:event.action==='load'?0.6:event.action==='read'?0.25:0.45;
  const fraction=Math.min(1,Math.max(0,(number-1+stage)/total));
  const detail=event.failed
    ? `Extracto ${number} de ${total}: requiere revisar la lectura`
    : event.complete
      ? `${count} ${count===1?'movimiento cargado':'movimientos cargados'}`
      : count
        ? `${count} ${count===1?'movimiento agregado':'movimientos agregados'}`
        : event.action==='read'?'Leyendo las páginas del documento':'Revisando el documento';
  let progress=attachmentProgressMessages.get('attachments');
  if(!progress){
    progress={node:push('msg--a msg--attachment-progress','Aurora',''),fraction:0};
    progress.node.setAttribute('role','status');
    progress.node.setAttribute('aria-live','polite');
    attachmentProgressMessages.set('attachments',progress);
    set($('.msg__b',progress.node),
      '<div class="load">'
      +'<div class="load__head"><span class="attachment-progress__label">Cargando extracto</span><span class="load__count" data-load-count></span></div>'
      +'<div class="load__track" data-load-track role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span class="load__fill" data-load-fill></span></div>'
      +'<div class="attachment-progress__detail" data-load-detail></div>'
      +'</div>');
  } else {
    progress.node.classList.remove('msg--attachment-progress-updated');
    void progress.node.offsetWidth;
    progress.node.classList.add('msg--attachment-progress-updated');
  }
  /* El avance no retrocede: una etapa que llega después de otra más
     avanzada no puede empujar la barra hacia atrás. */
  progress.fraction=Math.max(progress.fraction,fraction);
  const percent=Math.round(progress.fraction*100);
  const fill=$('[data-load-fill]',progress.node),track=$('[data-load-track]',progress.node);
  const countNode=$('[data-load-count]',progress.node),detailNode=$('[data-load-detail]',progress.node);
  if(fill)fill.style.width=percent+'%';
  if(track)track.setAttribute('aria-valuenow',String(percent));
  if(countNode)countNode.textContent=`${number} de ${total}`;
  if(detailNode)detailNode.textContent=detail;
  progress.node.classList.toggle('msg--action-complete',event.complete===true);
  progress.node.classList.toggle('msg--action-retry',event.failed===true);
  progress.node.setAttribute('aria-busy',String(!event.complete&&!event.failed));
  layoutMessage(progress.node);
  label=event.complete||event.failed
    ? `Extracto ${number} de ${total} listo · ${count} ${count===1?'movimiento':'movimientos'}`
    : event.action==='load'?'Cargando extracto '+number+' de '+total
    : event.action==='read'?'Leyendo extracto '+number+' de '+total
    : detail;

  return label;
}

let working = false, stopped = false;
export function isWorking(){ return working; }
export function stopTurn(){ if(!working) return; stopped = true; stop(); }
function workingUI(on){
  const button = $('#ask-send');
  if(button){ button.dataset.working = String(on); button.type = on ? 'button' : 'submit'; button.setAttribute('aria-label', on ? 'Detener respuesta' : 'Enviar'); button.title = on ? 'Detener · Esc' : 'Enviar'; }
  $('#agent-dot').dataset.busy = String(on);
  $('#agent-state').textContent = on ? 'pensando' : 'esperando';
  pillBusy(on ? 'pensando' : '');
}
function usageText(){
  const usage=usageSummary();
  const number=new Intl.NumberFormat('es-UY');
  return usage.responses+' respuestas · '+(usage.reported?number.format(usage.totalTokens)+' tokens reportados':'sin datos de tokens')+' · últimos 30 días';
}
function refreshUsageReadout(){
  const line=$('#usage-local');if(line)line.textContent=usageText();
}
async function runTurn(text, options = {}){
  if(working) return;
  working = true; stopped = false; workingUI(true);
  /* Un turno, un bloque de guía. Si el turno anterior dejó uno abierto, su
     texto ya está dicho y no vuelve a recibir nada. */
  resetGuide();
  let guideText = '';
  const thinkingStarted=performance.now();
  const thinkingMarkup=(label,arrival=false)=>'<span class="thinking-label'+(arrival?' thinking-label--arrival':'')+'">'+esc(label)+'</span><span class="thinking-dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="thinking-turn" aria-label="Turno del agente"></span><span class="thinking-elapsed" aria-label="Tiempo transcurrido">· 00:00</span>';
  let agentTurnNumber=0;
  let requestHasImages=false;
  let thinking = push('msg--a msg--thinking', 'Aurora', thinkingMarkup('Pensando',true));
  thinking.setAttribute('role', 'status');
  thinking.setAttribute('aria-live','polite');
  thinking.setAttribute('aria-busy','true');
  const updateThinkingElapsed=()=>{
    if(!thinking)return;
    const total=Math.floor((performance.now()-thinkingStarted)/1000);
    const hours=Math.floor(total/3600),minutes=Math.floor(total%3600/60),seconds=total%60;
    const elapsed=hours
      ? `${hours}:${String(minutes).padStart(2,'0')}:${String(seconds).padStart(2,'0')}`
      : `${String(minutes).padStart(2,'0')}:${String(seconds).padStart(2,'0')}`;
    const clock=$('.thinking-elapsed',thinking);
    if(clock)clock.textContent='· '+elapsed;
  };
  const updateThinkingTurn=turn=>{
    if(Number.isInteger(turn)&&turn>0)agentTurnNumber=turn;
    if(!thinking)return;
    const counter=$('.thinking-turn',thinking);
    if(counter)counter.textContent=agentTurnNumber?'Turno '+agentTurnNumber:'';
  };
  const thinkingClock=setInterval(updateThinkingElapsed,1000);
  const clearThinking = () => {
    if(!thinking) return;
    const node=thinking;
    thinking=null;
    node.setAttribute('aria-hidden','true');
    node.setAttribute('aria-busy','false');
    node.classList.add('msg--thinking-out');
    setTimeout(()=>node.remove(),300);
  };
  let thinkingLabel='Pensando', memoryStatus=false, thinkingPhase='active';
  const showThinking = (label,memory=false,phase='active') => {
    if(!thinking){
      thinking=push('msg--a msg--thinking','Aurora',thinkingMarkup(label));
      thinking.setAttribute('role','status');
      thinking.setAttribute('aria-live','polite');
      thinking.setAttribute('aria-busy','true');
      thinkingLabel='';memoryStatus=false;thinkingPhase='active';
      updateThinkingTurn(agentTurnNumber);
    }
    const node=$('.thinking-label',thinking);
    if(!node || (thinkingLabel===label&&memoryStatus===memory&&thinkingPhase===phase)) return;
    node.classList.remove('thinking-label--arrival','thinking-label--memory');
    node.textContent=label;
    if(memory) node.classList.add('thinking-label--memory');
    void node.offsetWidth;
    node.classList.add('thinking-label--arrival');
    thinking.classList.toggle('msg--action-complete',phase==='complete');
    thinking.classList.toggle('msg--action-retry',phase==='retry');
    thinkingLabel=label;memoryStatus=memory;thinkingPhase=phase;
    updateThinkingElapsed();
  };
const memorySaved = result => {
  const durable=result?.persisted===true;
  const title=durable?'Memoria guardada':'Memoria disponible en esta sesión';
  const descriptions=[...new Set((Array.isArray(result?.items)?result.items:[])
    .map(item=>String(item?.description||'').trim().replace(/[.!?…]+$/,'')).filter(Boolean))];
  const summary=descriptions.slice(0,3).join(' · ')||'Tu pedido';
  const more=descriptions.length>3?` · ${descriptions.length-3} más`:'';
  const detail=durable
    ? `Guardé en memoria: ${summary}${more}. Lo voy a tener presente en próximas conversaciones.`
    : `Guardé en memoria durante esta sesión: ${summary}${more}. No quedó guardado para futuras conversaciones.`;
    const block=push('msg--a msg--memory-saved','Aurora',
      '<span class="memory-saved__icon" aria-hidden="true">✓</span>'+
      '<span class="memory-saved__copy"><span class="memory-saved__title">'+esc(title)+'</span>'+
      '<span class="memory-saved__detail">'+esc(detail)+'</span></span>');
    block.setAttribute('role','status');
    block.setAttribute('aria-live','polite');
    block.dataset.persisted=durable?'true':'false';
  };
  /** @type {any} */
  let turnOutcome = { ok:false, reason:'session-unavailable' };
  try {
  const session = config().provider === 'chatgpt' ? await liveSession() : null;
  if(stopped) return;
  if(config().provider === 'chatgpt' && !session){
    say('No pude renovar tu sesión de ChatGPT' + (SESSION_ERROR ? ' (' + esc(SESSION_ERROR) + ')' : '') +
      '. Volvé a intentar; si el permiso venció, conectate de nuevo.', { settings:true });
    SESSION_ERROR = '';
    syncConnect();
    return;
  }
  const dot = $('#agent-dot'), state = $('#agent-state');
  if(dot) dot.dataset.busy = 'true';
  if(state) state.textContent = 'pensando';

  pillBusy('Leyendo tu pregunta');
  const messages = new Map();
  let frame = 0;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let lastFrame = 0;
  function renderStreaming(now = performance.now(), flush = false){
    frame = 0;
    const log = $('#log');
    const follow = log && log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    let pending = false;
    const elapsed = lastFrame ? Math.min(100, now - lastFrame) : 16;
    lastFrame = now;
    for(const entry of messages.values()){
      if(!entry.node.classList.contains('msg--streaming')) continue;
      const end = flush || reducedMotion.matches ? entry.text.length : revealEnd(entry.text, entry.shown, elapsed);
      if(end > entry.shown){
        const body = $('.msg__b', entry.node);
        renderStreamingProse(body, entry.text.slice(0, end), entry, !flush && !reducedMotion.matches);
        entry.shown = end;
        layoutMessage(entry.node);
      }
      if(end < entry.text.length) pending = true;
    }
    if(follow) log.scrollTop = log.scrollHeight;
    if(pending) frame = requestAnimationFrame(renderStreaming);
    else lastFrame = 0;
  }
  const res = await ask(text, {
    displayText:options.displayText,
    attachmentAuthorization:options.attachmentAuthorization,
    session: session,
    getSession: async () => {
      const live = await liveSession();
      if(live && !planGranted(live.scope)) throw new Error('Esta sesión no tiene permiso para usar la IA. Volvé a autorizar la cuenta de OpenAI desde Ajustes.');
      return live;
    },
    confirm: askConfirm,
    onText: (text, { step, done, discard }) => {
      /* La respuesta final reemplaza el mensaje de carga: la persona ve un
         solo mensaje por toda la carga, no la carga y después el resumen. */
      if(done&&!discard){
        for(const [key,progress] of attachmentProgressMessages){
          attachmentProgressMessages.delete(key);
          progress.node.remove();
        }
      }
      if(discard){
        const entry=messages.get(step);
        if(entry){
          messages.delete(step);
          entry.node.classList.remove('msg--streaming');
          entry.node.classList.add('msg--discarding');
          entry.node.setAttribute('aria-busy','false');
          entry.node.setAttribute('aria-hidden','true');
          setTimeout(()=>entry.node.remove(),220);
        }
        showThinking('Preparando el siguiente paso');
        return;
      }
      clearThinking();
      /* El texto del modelo entra en el bloque de guía, no en un mensaje
         nuevo. Antes quedaban los dos: el bloque con lo que había que hacer y,
         abajo, el mismo contenido dicho otra vez. El bloque decide: si repite,
         no agrega; si aporta algo, lo suma adentro. */
      const guide = currentGuide();
      if(guide){
        guideText = done ? text : guideText + text;
        if(done) guide.absorb(guideText);
        return;
      }
      let entry = messages.get(step);
      const log = $('#log');
      const scrollTop = log?.scrollTop || 0;
      const follow = log && log.scrollHeight - scrollTop - log.clientHeight < 80;
      if(!entry){
        entry = { node:push('msg--a msg--streaming', 'Agente', ''), text:'', shown:0 };
        entry.node.setAttribute('aria-busy', 'true');
        messages.set(step, entry);
        if(log && !follow) log.scrollTop = scrollTop;
      }
      entry.text = done ? text : entry.text + text;
      if(done){
        set($('.msg__b', entry.node), mdToHtml(entry.text));
        entry.node.classList.remove('msg--streaming');
        entry.node.setAttribute('aria-busy', 'false');
        layoutMessage(entry.node);
        if(follow) log.scrollTop = log.scrollHeight;
      } else if(!frame) frame = requestAnimationFrame(renderStreaming);
    },
    onUsage: usage => { recordUsage(usage); refreshUsageReadout(); },
    onProgress: event => {
      let label='';
      if(event.type==='request-start'){
        updateThinkingTurn(Number.isInteger(event.step)?event.step+1:0);
        requestHasImages=Number(event.images)>0;
        label=event.attachment
          ? (event.totalFiles===1?'Revisando el extracto adjunto':`Revisando ${event.totalFiles} archivos adjuntos`)
          : 'Pensando';
      } else if(event.type==='response-start' || event.type==='response.created' || event.type==='response.in_progress'){
        label=event.attachment
          ? (requestHasImages?'Interpretando las páginas del documento':'Analizando los extractos adjuntos')
          : 'Procesando tu consulta';
      } else if(event.type==='tool-start'){
        const toolLabels={
          inspect_ledger:'Consultando movimientos guardados'
        };
        label=toolLabels[event.name]||actionStatus({name:event.name});
      } else if(event.type==='attachment-file-progress'){
        label=renderAttachmentProgress(event);
      }
      if(!label)return;
      showThinking(label);
      $('#agent-state').textContent=label;
      pillBusy(label);
    },
    onStep: ({ call, result }) => {
      const name=actionStatus(call);
      if(result?.skipped){
        showThinking('Continuando con el análisis');
        $('#agent-state').textContent='pensando';
        pillBusy('Pensando');
        return;
      }
      if(result === undefined){
        const isMemory=call?.name==='manage_memory'&&call?.args?.action==='save';
        showThinking(name,isMemory);
        $('#agent-state').textContent=name;
        pillBusy(name);
        return;
      }
      const isMemorySave=call?.name==='manage_memory'&&call?.args?.action==='save';
      const savedMemory=isMemorySave&&result?.ok!==false&&result?.saved===true;
      const bad=result?.ok===false;
    if(savedMemory) memorySaved(result);
    const phase=savedMemory?'active':bad?'retry':'complete';
    let followup='Preparando el siguiente paso';
    if(savedMemory)followup='Preparando la respuesta';
    else if(bad)followup='Ajustando el siguiente paso';
    else if(call?.name==='inspect_ledger')followup='Integrando los resultados';
    showThinking(followup,false,phase);
      $('#agent-state').textContent='pensando';
      /* Full tool results stay in the agent transcript above so Aurora can
         repair a failed read. The chat shows only live progress; raw parser
         diagnostics can contain dozens of rows and are not useful to the
         person using the app. */
      pillBusy(bad ? 'Revisando' : 'Pensando');
    }
  });
  turnOutcome = res;
  if(dot) dot.dataset.busy = 'false';
  if(state) state.textContent = 'esperando';

  pillBusy('');
  if(frame) cancelAnimationFrame(frame);
  renderStreaming(performance.now(), true);
  if(!res.ok){
    for(const entry of messages.values()){
      if(!entry.node.classList.contains('msg--streaming')) continue;
      entry.node.classList.remove('msg--streaming');
      entry.node.classList.add('msg--interrupted');
      entry.node.setAttribute('aria-busy', 'false');
      layoutMessage(entry.node);
    }

    clearThinking();
    if(res.reason === 'stopped') push('msg--sys', 'Sistema', 'Respuesta detenida.');
    /* Never attach `text` as a visible retry action here. In attachment-only
       turns it contains app-authored instructions and private file metadata,
       not words the person wrote. */
    else say(esc(failure(res)), { settings:true });
    return;
  }

  if(!messages.size && !guideText && 'text' in res) say(mdToHtml(res.text || ''));
  return res;
  } finally { clearInterval(thinkingClock); clearThinking(); working = false; workingUI(false); window.dispatchEvent(new CustomEvent('av:turn-complete', { detail:turnOutcome })); }
}


function scopesLine(){
  const s = (SESSION && SESSION.scope) || SCOPE_IDENTITY;
  const parts = (s + '').split(/\s+/).filter(Boolean);
  /* Sin el permiso de uso del plan no hay funciones de IA, así que el aviso
     no es una nota al pie: dice qué falta y con qué botón se arregla. */
  const plan = SESSION && planGranted(SESSION.scope);
  return '<div class="sscopes">' +
    '<span class="sscopes__k">Permisos otorgados</span>' +
    '<code>' + esc(parts.join(' · ') || '—') + '</code>' +
    (plan ? '' : '<span class="sscopes__n">Falta el permiso de uso de la IA. Volvé a autorizar la cuenta para que el agente pueda leer y responder.</span>') +
  '</div>';
}

function chatgptBlock(){
  const acct = SESSION && SESSION.account
    ? (SESSION.account.email || SESSION.account.name || 'cuenta conectada') : null;
  const connected = !!SESSION?.authenticated;
  const granted = connected && planGranted(SESSION.scope);
  return '<div class="srow srow--stack" id="set-chatgpt-block">' +
    '<div class="srow__k"><div class="srow__l">ChatGPT</div><span class="srow__tag">OpenAI</span></div>' +
    '<div class="srow__d">Iniciá sesión con tu cuenta de OpenAI. Elegí el modelo de tu cuenta o escribí su identificador.</div>' +
    '<div class="srow__c srow__c--block"><div class="sbtnrow">' +
      (connected
        ? '<button class="sbtn" type="button" id="set-signout">Cerrar sesión</button>' +
          '<span class="sconn sconn--acct" data-on="' + (granted ? 'true' : 'false') + '">' + esc(acct || 'cuenta conectada') + '</span>'
        : '<button class="chatgpt chatgpt--sm" type="button" id="set-chatgpt">' +
            '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l7.2 3.4v5.3c0 4.3-2.9 8-7.2 9.7-4.3-1.7-7.2-5.4-7.2-9.7V6z"/></svg>' +
            '<span>Continuar con ChatGPT</span></button>') +
    '</div>' +
    (connected && !granted
      ? '<button class="chatgpt chatgpt--sm" type="button" id="set-chatgpt-plan"><span>Autorizar el uso de la IA</span></button>'
      : '') +
    '<button class="link" type="button" id="set-chatgpt-new">Conectar una cuenta nueva</button>' +
    '<div class="srow__d">Autorizá a Aurora a usar tu plan de ChatGPT desde el navegador. El agente necesita ese permiso para leer documentos y responder.</div></div>' +
    (connected ? scopesLine() : '') +
    (granted
      ? '<div class="plan-usage"><span class="micro">USO DE AURORA · ÚLTIMOS 30 DÍAS</span>' +
          '<span class="plan-usage__local" id="usage-local">' + esc(usageText()) + '</span>' +
          '<a class="link link--acc" href="https://chatgpt.com/settings/usage" target="_blank" rel="noopener">Administrar uso en ChatGPT ↗</a>' +
          '<span class="srow__d">El cupo restante y los límites de tu plan se consultan en ChatGPT; Aurora no puede leer un saldo disponible exacto.</span></div>'
      : '') +
  '</div>';
}

function settingsMarkup(){
  return '<div class="sgroup" id="set-agent"><div class="sgroup__k"><span class="micro">Conexión</span><hr class="rule"></div>' + chatgptBlock() + '<div class="srow srow--stack"><div class="srow__l">Modelo</div><div class="srow__d">Buscá, elegí de la lista o escribí un ID. No cambiamos a otro modelo si falla.</div><div class="model-picker"><div class="model-picker__row"><input class="sinput" id="set-model" role="combobox" aria-label="Modelo de ChatGPT" aria-autocomplete="list" aria-expanded="false" aria-controls="model-options" value="' + esc(config().model || CHATGPT_MODEL) + '"><button type="button" class="sbtn" id="model-toggle" aria-label="Mostrar modelos">⌄</button></div><div class="model-picker__options" id="model-options" role="listbox" hidden></div></div></div></div>';
}
let models = [];
function mountModelPicker(){
  const input = $('#set-model'), options = $('#model-options');
  if(!input || !options) return;
  const paint = filter => {
    const candidates = models.filter(model => (model.slug + ' ' + (model.display_name || '')).toLowerCase().includes(filter.toLowerCase()));
    set(options, candidates.map(model => '<button type="button" role="option" aria-selected="' + (model.slug === config().model) + '" data-model="' + esc(model.slug) + '">' + esc(model.display_name || model.slug) + '<small>' + esc(model.slug) + '</small></button>').join('') || '<div class="srow__d">Podés usar un ID personalizado.</div>');
    options.hidden = false; input.setAttribute('aria-expanded', 'true');
  };
  const choose = () => { const model = input.value.trim(); if(model && model.length <= 150){ configure({ model }); P.model = model; } };
  const close = () => { options.hidden = true; input.setAttribute('aria-expanded', 'false'); };
  const open = async filter => {
    paint(filter);
    if(!models.length){
      try { const response = await fetch('/api/openai/models'); if(response.ok){ const data = await response.json(); models = (data.models || []).filter(model => model.visibility === 'list' && model.slug); if(input.isConnected && !options.hidden) paint(filter); } } catch { /* custom IDs still work */ }
    }
  };
  input.addEventListener('input', () => void open(input.value));
  input.addEventListener('change', choose);
  input.addEventListener('keydown', event => {
    if(event.key === 'Enter'){ event.preventDefault(); choose(); close(); }
    if(event.key === 'Escape'){ event.stopPropagation(); close(); }
    if(event.key === 'ArrowDown'){ event.preventDefault(); void open(''); options.querySelector('button')?.focus(); }
  });
  options.addEventListener('click', event => { const model = event.target.closest('[data-model]')?.dataset.model; if(model){ input.value = model; choose(); close(); input.focus(); } });
  $('#model-toggle').addEventListener('click', () => { if(options.hidden) void open(''); else close(); });
}
function wireSettingsAgent(){
  let rendered = '';
  const render = (body0) => {
    const body = body0 || $('#set-body'); if(!body) return;
    const markup = settingsMarkup(), existing = $('#set-agent');
    if(existing && markup === rendered) return;
    rendered = markup;
    if(existing) existing.replaceWith(htmlToNode(markup));
    else body.insertBefore(htmlToNode(markup), body.firstChild);
    mountModelPicker();
    refreshUsageReadout();
    $('#set-chatgpt')?.addEventListener('click', async () => { await connectChatGPT(); render(); });
    $('#set-chatgpt-plan')?.addEventListener('click', async () => { await connectChatGPT(); render(); });
    $('#set-chatgpt-new')?.addEventListener('click', async () => { await connectChatGPT({ newRegistration:true }); render(); });
    $('#set-signout')?.addEventListener('click', async () => { await signOut(); render(); });
  };
  load();
  void auth.load().then(() => { render(); syncConnect(); });
  render(); return render;
}
async function connectChatGPT(options = {}){
  push('msg--sys', 'Sistema', 'Abriendo el navegador…');
  const result = await signIn(options);
  push('msg--sys', 'Sistema', esc(result.ok ? result.note || 'ChatGPT conectado.' : result.reason_es));
  syncConnect(); return result;
}
function mountConnect(){
  const form = $('#ask'); if(!form) return;
  $('#ask-connect')?.remove();
  form.insertBefore(htmlToNode(connectMarkup()), $('.ask__box', form) || null);
  $('#ask-chatgpt')?.addEventListener('click', () => connectChatGPT());
  $('#ask-open-settings-2')?.addEventListener('click', async () => { (await import('../../app/settings.js')).open(); });
  syncConnect();
}
export { SESSION, connectMarkup, forgetThread, liveSession, mdToHtml, mountConnect, renderAttachmentProgress, restoreThread, runTurn,
  sessionState, settingsMarkup, signIn, signOut, syncConnect, wireSettingsAgent };
