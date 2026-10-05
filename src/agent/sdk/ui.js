import { newConversation } from '../chat-history.js';
import { P, setAccountName } from '../../app/prefs.js';
import { revealEnd } from '../stream-reveal.js';
import { layoutMessage } from '../message-layout.js';
import { ask, clearMemory, configure, config, load, loadThread, restore, stop, CHATGPT_MODEL } from './agent.js';
import { planGranted, SCOPE_IDENTITY } from './oauth.js';
import { host } from './bridge.js';
import { push, say } from '../places.js';
import { esc, set } from '../../dom/writer.js';
import { $ } from '../../util/dom.js';
import { busy as pillBusy } from '../../app/console.js';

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
  }
  return result;
}
const auth = {
  login:options => sessionAction('login', options),
  load:async () => (await sessionAction('status')).auth,
  live:async () => { const result = await sessionAction('live'); return result?.ok ? result.auth : null; },
  logout:() => sessionAction('logout'),
  plan:on => sessionAction('plan', { on }),
  error:() => authError,
};
async function signIn(options = {}){ return auth.login(options); }
async function liveSession(){ const record = await auth.live(); SESSION_ERROR = auth.error(); return record; }
async function signOut(){
  const result = await auth.logout();
  push('msg--sys', 'Sistema', esc(result.note || 'Cerré la sesión de ChatGPT.'));
  syncConnect(); return result;
}
async function togglePlan(on){ return auth.plan(on); }
function htmlToNode(html){
  const doc = new DOMParser().parseFromString('<body>' + html + '</body>', 'text/html');
  const frag = document.createDocumentFragment();
  for(const node of Array.from(doc.body.childNodes)) frag.appendChild(document.importNode(node, true));
  return frag;
}
function syncConnect(){
  const box = $('#ask-connect'); if(!box) return;
  const on = !!SESSION?.authenticated && SESSION.usePlan && planGranted(SESSION.scope);
  box.dataset.on = on ? 'true' : 'false';
  const button = $('#ask-chatgpt', box); if(button) button.hidden = on;
  const who = $('#ask-who', box); if(who) who.hidden = !on;
  const label = $('#ask-who-name', box); if(label) label.textContent = SESSION?.account?.email || 'ChatGPT';
}
function connectMarkup(){
  return '<div class="askc" id="ask-connect" data-on="false">' +
    '<button class="chatgpt" type="button" id="ask-chatgpt"><span>Continuar con ChatGPT</span></button>' +
    '<span class="askc__who" id="ask-who" hidden><span id="ask-who-kind">ChatGPT</span> · <b id="ask-who-name"></b>' +
    '<button class="link askc__swap" type="button" id="ask-open-settings-2">cambiar</button></span></div>';
}
async function askConfirm(t, args){
  const previewArgs = t.name === 'import_statement' ? { ...args, stage:'preview' } : { ...args, preview:true };
  const preview = await t.run(previewArgs);
  if(stopped) return false;
  if(preview?.ok === false){ push('msg--sys', 'Validación', esc(preview.reason_es || 'No pude validar el cambio.')); return false; }
  const summary = preview.verdict_es || (preview.matches !== undefined ? preview.matches + ' movimientos seleccionados.' : (preview.sample?.length || 0) + ' cambios para revisar.');
  const sample = (preview.sample || []).slice(0,6).map(item => {
    const row = item.before || item;
    const next = item.after || item;
    const category = item.proposedCategory || next.category || next.cat;
    const current = row.category || row.cat || '';
    const amount = next.amount ?? next.amt;
    const date = typeof row.date === 'number' ? new Date(row.date).toLocaleDateString('es-UY') : row.date;
    return esc([date, row.description || row.desc, amount !== undefined ? String(amount) + ' ' + (next.currency || next.cur || '') : '', category && category !== current ? current + ' → ' + category : category].filter(Boolean).join(' · '));
  }).join('<br>');
  return new Promise(resolve => {
    const detail = t.name === 'import_statement' ? 'Cargar el extracto validado (' + esc(args.mode || 'append') + ').' : t.name === 'remove_data' ? 'Borrar los movimientos seleccionados.' : t.name === 'edit_movements' || t.name === 'categorize_movements' ? 'Actualizar los movimientos seleccionados.' : t.name === 'commit_extract'
      ? 'Reemplazar el extracto actual con <b>' + esc(String((args && args.extract_id) || '')) + '</b>.'
      : t.name === 'clear_extract'
      ? 'Borrar todos los movimientos cargados.'
      : 'Recordar el formato de <b>' + esc(String((args && args.bank) || 'ese banco')) + '</b>.';
    const w = push('msg--sys', 'Confirmación', esc('El agente quiere escribir: ') + detail +
      '<p>' + esc(summary) + '</p>' + (sample ? '<div class="confirm-preview">' + sample + '</div>' : '') + '<div class="msg__act"><button class="link link--acc" type="button" data-ok="1">Sí, hacelo</button>' +
      '<button class="link" type="button" data-no="1">No</button></div>');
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
  if(res.reason === 'silent'){

    const f = res.failures || [];
    if(f.length){
      const counts = {};
      f.forEach(x => { counts[x.name] = (counts[x.name] || 0) + 1; });
      const worst = f.slice().sort((a, b) => (b.why ? b.why.length : 0) - (a.why ? a.why.length : 0))[0];
      const list = Object.keys(counts)
        .map(n => n + ' ×' + counts[n])
        .join(', ');
      return 'No llegué a responder: leí ' + f.length + ' herramienta' + (f.length === 1 ? '' : 's') +
        ' y todas fallaron (' + list + ').' +
        (worst && worst.why ? ' La primera: ' + worst.why + '.' : '') +
        ' Volvé a preguntar en un momento; si sigue, fijate en Ajustes → Conexión.';
    }
    return 'El modelo se quedó pensando y no devolvió nada. Volvé a preguntar.';
  }
  if(res.reason === 'provider-error'){
    if(st === 401) return 'ChatGPT no aceptó la sesión. Volvé a iniciar sesión.';
    if(st === 403) return 'Esta cuenta no tiene permiso para completar la consulta.';
    if(st === 429) return 'Llegaste al límite de uso de ChatGPT. Volvé a intentar más tarde.';
    if(st >= 500) return 'ChatGPT no está disponible. Volvé a intentar.';
    return 'ChatGPT rechazó la consulta: ' + raw;
  }
  return raw || 'No pude responder.';
}

function restoreThread(){
  const rows = loadThread();
  if(!rows.length) return 0;
  restore(rows);
  const log = $('#log');
  if(!log) return rows.length;
  log.replaceChildren();
  for(const r of rows){

    push(r.role === 'user' ? 'msg--u' : 'msg--a',
      r.role === 'user' ? 'Vos' : 'Agente',
      mdToHtml(r.content));
  }
  return rows.length;
}

function forgetThread(){
  if(working) stopTurn();
  newConversation();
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
async function runTurn(text){
  if(working) return;
  working = true; stopped = false; workingUI(true);
  let thinking = push('msg--a msg--thinking', 'Aurora', '<span class="thinking-label">Pensando</span><span class="thinking-dots" aria-hidden="true"><i></i><i></i><i></i></span>');
  thinking.setAttribute('role', 'status');
  const clearThinking = () => { thinking?.remove(); thinking = null; };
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

  pillBusy('leyendo tu pregunta');
  const messages = new Map();
  let frame = 0;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let lastFrame = 0;
  const letters = new Intl.Segmenter(undefined, { granularity:'grapheme' });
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
        const chunk = entry.text.slice(entry.shown, end);
        if(flush || reducedMotion.matches){
          body.appendChild(document.createTextNode(chunk));
        } else {
          let index = 0;
          for(const { segment } of letters.segment(chunk)){
            if(/\s/u.test(segment)){
              body.appendChild(document.createTextNode(segment));
              entry.word = null;
              continue;
            }
            // Keep letters of a word together when wrapping, across chunks.
            if(!entry.word){
              entry.word = document.createElement('span');
              entry.word.className = 'msg__word';
              body.appendChild(entry.word);
            }
            const word = entry.word;
            const letter = document.createElement('span');
            letter.className = 'msg__reveal';
            letter.textContent = segment;
            letter.style.animationDelay = Math.min(index++ * 4, 40) + 'ms';
            word.appendChild(letter);
            letter.addEventListener('animationend', () => {
              if(!letter.isConnected) return;
              letter.replaceWith(document.createTextNode(segment));
              word.normalize();
            }, { once:true });
          }
        }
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
    session: session,
    getSession: async () => {
      const live = await liveSession();
      if(live && (!live.usePlan || !planGranted(live.scope))) throw new Error('Esta sesión no tiene permiso para usar el plan de ChatGPT.');
      return live;
    },
    confirm: askConfirm,
    onText: (text, { step, done }) => {
      clearThinking();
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
    onStep: ({ call, tool: t, result }) => {
      const key = (t && t.name) || (call && call.name) || '';
      const name = ({ import_statement:'Leyendo el extracto', inspect_ledger:'Revisando tus movimientos', categorize_movements:'Organizando categorías', edit_movements:'Corrigiendo movimientos', present_insight:'Mostrando la lectura', configure_view:'Preparando la vista', export_ledger:'Exportando el extracto', remove_data:'Borrando la selección' })[key] || 'Revisando';
      pillBusy(result === undefined ? name : (result && result.ok === false ? name + ' · no se pudo' : name));
      if(result === undefined){
        if(!thinking){ thinking = push('msg--a msg--thinking', 'Aurora', '<span class="thinking-label">Leyendo tus datos</span><span class="thinking-dots" aria-hidden="true"><i></i><i></i><i></i></span>'); thinking.setAttribute('role','status'); }
        else $('.thinking-label', thinking).textContent = 'Leyendo tus datos';
        return;
      }
      if(thinking) $('.thinking-label', thinking).textContent = 'Pensando';
      const bad = result && result.ok === false;

      push('msg--sys', 'Herramienta', esc(name) + ' · ' + (bad ? (result.reason_es || result.reason || 'falló') : 'listo'));
    }
  });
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
    else say(esc(failure(res)), { settings:true, ask:text });
    return;
  }

  if(!messages.size) say(mdToHtml(res.text));
  } finally { clearThinking(); working = false; workingUI(false); }
}

function mdToHtml(text){
  let out = esc(String(text || ''));
  out = out.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  out = out.replace(/(^|\s)\*([^*\n]+)\*/g, '$1<em>$2</em>');
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  return out.replace(/\n{2,}/g, '<br><br>').replace(/\n/g, ' ');
}

function scopesLine(){
  const s = (SESSION && SESSION.scope) || SCOPE_IDENTITY;
  const parts = (s + '').split(/\s+/).filter(Boolean);
  const plan = SESSION && SESSION.usePlan;
  return '<div class="sscopes">' +
    '<span class="sscopes__k">Permisos otorgados</span>' +
    '<code>' + esc(parts.join(' · ') || '—') + '</code>' +
    (plan ? '' : '<span class="sscopes__n">Identidad solamente: tu plan no se toca.</span>') +
  '</div>';
}

function chatgptBlock(){
  const acct = SESSION && SESSION.account
    ? (SESSION.account.email || SESSION.account.name || 'cuenta conectada') : null;
  return '<div class="srow srow--stack" id="set-chatgpt-block">' +
    '<div class="srow__k"><div class="srow__l">ChatGPT</div><span class="srow__tag">OpenAI</span></div>' +
    '<div class="srow__d">Iniciá sesión con tu cuenta de OpenAI. Elegí el modelo de tu cuenta o escribí su identificador.</div>' +
    '<div class="srow__c srow__c--block"><div class="sbtnrow">' +
      (SESSION?.authenticated
        ? '<button class="sbtn" type="button" id="set-signout">Cerrar sesión</button>' +
          '<span class="sconn sconn--acct" data-on="true">' + esc(acct || 'cuenta conectada') + '</span>'
        : '<button class="chatgpt chatgpt--sm" type="button" id="set-chatgpt">' +
            '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l7.2 3.4v5.3c0 4.3-2.9 8-7.2 9.7-4.3-1.7-7.2-5.4-7.2-9.7V6z"/></svg>' +
            '<span>Continuar con ChatGPT</span></button>') +
    '</div><button class="link" type="button" id="set-chatgpt-new">Conectar una cuenta nueva</button>' +
    '<div class="srow__d">Autorizá a Aurora a usar tu plan de ChatGPT desde el navegador.</div></div>' +
    (SESSION?.authenticated
      ? '<div class="srow__d srow__d--tight" style="grid-column:1/-1">' +
          '<label class="sswitch"><input type="checkbox" data-plan' + (SESSION.usePlan ? ' checked' : '') +
          ' aria-label="Usar el plan de ChatGPT"><i aria-hidden="true"></i></label> ' +
          '<b>Dejar que el agente use mi plan de ChatGPT.</b> Apagado, sólo usa tu identidad.' +
        '</div>' + scopesLine()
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
    $('#set-chatgpt')?.addEventListener('click', async () => { await connectChatGPT(); render(); });
    $('#set-chatgpt-new')?.addEventListener('click', async () => { await connectChatGPT({ newRegistration:true }); render(); });
    $('#set-signout')?.addEventListener('click', async () => { await signOut(); render(); });
    const plan = $('#set-agent [data-plan]');
    plan?.addEventListener('change', async () => {
      const result = await togglePlan(plan.checked);
      if(!result.ok) push('msg--sys', 'Sistema', esc(result.reason_es));
      render(); syncConnect();
    });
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
export { SESSION, connectMarkup, forgetThread, liveSession, mdToHtml, mountConnect, restoreThread, runTurn,
  settingsMarkup, signIn, signOut, syncConnect, togglePlan, wireSettingsAgent };
