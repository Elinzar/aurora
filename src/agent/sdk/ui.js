import { ask, clearMemory, configure, config, load, loadThread, restore, setKey, CHATGPT_MODEL } from './agent.js';
import { fetchModels, label as modelLabel, search, testConnection } from './openrouter.js';
import { accountOf, authorizeUrl, DYNAMIC_CLIENT, exchange, expiring, fetchJwks, grantedScopes, issuedFrom, newAttempt, planGranted, preflight, refresh, RESOURCE, SCOPE_IDENTITY, SCOPE_PLAN, verifyIdToken } from './oauth.js';
import { host } from './bridge.js';
import { push, say } from '../places.js';
import { esc, set } from '../../dom/writer.js';
import { $ } from '../../util/dom.js';
import { busy as pillBusy } from '../../app/console.js';
/* AGENT/SDK/UI */




/* ================================================================
   TWO SURFACES, ONE TRUTH
   ------------------------------------------------------------
   The chat gets exactly one AI button — "Continuar con ChatGPT" —
   because the branding rules for that sign-in allow no variant of the
   label, and because a chat with two ways to connect to an AI is a
   chat that has to explain which one to use.

   Settings → Agente gets both paths plus the inventory, because that is
   where someone goes on purpose.

   Both call the same functions the tools call. Nothing here holds a
   copy of the truth.
   ================================================================ */

/** @type {any} */
let SESSION = null;
let MODELS = [];
/**
 * What the catalogue last said.
 *
 * It lives here rather than in the DOM because every gesture that
 * produces it also re-renders the group — a status line written into a node
 * that is replaced on the next line is a status line nobody reads.
 */
let MODEL_NOTE = '';
/** Why the last refresh failed, for the message that follows it. */
let SESSION_ERROR = '';

/* ---------------------------------------------------------------
   ChatGPT
   --------------------------------------------------------------- */
async function sessionState(){
  const r = await host('token_get');
  if(!r.ok) return null;
  return r.auth || null;
}

/**
 * The whole sign-in, in the order it has to happen.
 *
 * The loopback listener is started BEFORE the browser opens: the provider
 * can redirect before a listener that was started afterwards has bound its
 * port, and the resulting "connection refused" is indistinguishable from the
 * user having closed the tab.
 */
async function signIn(){
  const at = await newAttempt();
  const hid = await host('host_id');
  if(!hid.ok) return { ok:false, reason:'no-host', reason_es:'La conexión con ChatGPT necesita la aplicación instalada.' };

  const store = await sessionState();
  const saved = store && store.client_id;
  const first = !saved;

  const uri = await host('redirect_uri');
  const scope = (store && store.usePlan) ? (SCOPE_IDENTITY + ' ' + SCOPE_PLAN) : SCOPE_IDENTITY;

  /* Checked BEFORE the port is armed and before the browser opens. OpenAI
     renders a refusal in the browser and does not redirect the loopback, so
     a request it is certain to refuse costs the whole ten-minute timeout and
     is then reported as the one thing that did not happen. */
  const ready = preflight({
    client_id: saved || DYNAMIC_CLIENT,
    redirect_uri: uri.uri,
    host_id: hid.id,
    first_registration: first
  });
  if(!ready.ok) return ready;

  const url = authorizeUrl({
    client_id: saved || DYNAMIC_CLIENT,
    redirect_uri: uri.uri,
    scope: scope,
    resource: RESOURCE,
    host_id: hid.id,
    name_hint: 'Aurora Agente Personal Financiero',
    first_registration: first,
    /* Only meaningful for a return, and only from the LAST verified sign-in:
       the retained ID token names the account, the email pre-selects it. */
    id_token: first ? '' : ((store && store.id_token) || ''),
    login_hint: first ? '' : ((store && store.account && store.account.email) || '')
  }, at);
  /* The port is bound BEFORE the browser opens. Arming it afterwards — which
     is what this used to do, in the opposite order — is a race that a person
     usually wins by taking seconds to choose an account, and that a returning
     sign-in does not: there the redirect comes straight back, the port is not
     listening yet, and the failure is reported as OpenAI never answering. */
  const armed = await host('oauth_arm', { state: at.state });
  if(!armed.ok){
    return { ok:false, reason: armed.reason || 'listen-failed',
      reason_es: armed.reason_es || 'No pude abrir el puerto local para recibir el enlace.' };
  }

  const opened = await host('oauth_open', { url: url });
  if(!opened.ok) return { ok:false, reason:'open-failed', reason_es: opened.reason || 'No pude abrir el navegador.' };

  const got = await host('oauth_await', { state: at.state });
  if(!got.ok){
    /* Pass the host's reason through. Collapsing a refusal into "I never
       heard back" is how a person who deliberately declined ends up
       debugging an app that is working exactly as they asked.

       And when nothing at all comes back, say what we actually know: we
       cannot see the page the browser is showing. OpenAI answers a request
       it refuses IN that page, and it does not redirect the loopback, so a
       refusal on their side reaches us as silence. Saying "OpenAI no volvió
       a responder" alone sent the last report looking for a network fault
       that was never there. */
    const timedOut = got.reason === 'timeout' || got.reason === 'no-callback';
    return { ok:false, reason: got.reason || 'no-callback',
      reason_es: got.reason_es || (timedOut
        ? 'OpenAI no devolvió el enlace. Si la página que se abrió mostraba un error, la causa está de ese lado y no en la app: volvé a intentar en un momento.'
        : 'No volví a recibir el enlace del navegador.') };
  }

  /* The issued id arrives in the callback. For a first registration its
     absence means registration did not complete; for a return sign-in a
     DIFFERENT id than the one we asked with is a different account, and
     silently adopting it would rebind this host to somebody else. */
  const issued = issuedFrom(got);
  const clientId = issued || saved;
  if(first && !issued){
    return { ok:false, reason:'registration-incomplete', reason_es:'OpenAI no devolvió el identificador de la aplicación, así que el registro no se completó.' };
  }
  if(!first && issued && issued !== saved){
    return { ok:false, reason:'client-mismatch', reason_es:'OpenAI devolvió un identificador distinto al de esta cuenta. No lo voy a cambiar por tu cuenta.' };
  }
  if(!clientId) return { ok:false, reason:'no-client', reason_es:'No tengo un identificador de cliente para canjear este código.' };

  let tokens;
  try {
    tokens = await exchange({ client_id: clientId, redirect_uri: uri.uri, code: got.code, verifier: at.verifier, resource: RESOURCE });
  } catch (e){
    return { ok:false, reason:'exchange-failed', reason_es: 'OpenAI no aceptó el canje: ' + ((e && e.message) || String(e)) };
  }

  /* Verify before storing. A token that cannot be verified is not a
     session, it is a string somebody handed us. A response with NO id token
     is a failure rather than a downgrade: identity is the whole product of
     this exchange, and a session we cannot attribute to a person is a
     session we must not act on. */
  if(typeof tokens.id_token !== 'string' || !tokens.id_token){
    return { ok:false, reason:'no-id-token', reason_es:'OpenAI no devolvió un token de identidad, así que no puedo saber quién sos. No lo guardo.' };
  }
  let claims = null;
  try {
    const jwks = await fetchJwks();
    claims = await verifyIdToken(tokens.id_token, {
      jwks, issuer:'https://auth.openai.com', audience: clientId, nonce: at.nonce
    });
  } catch (e){
    return { ok:false, reason:'bad-token', reason_es:'El token que volvió no pasa la verificación: ' + ((e && e.message) || String(e)) };
  }

  /* What OpenAI GRANTED, which is not what we asked for. The person can
     approve the sign-in and decline to let the app spend their plan, and a
     toggle in our own settings has no authority over that answer. */
  const granted = grantedScopes(tokens.scope);
  const usePlan = planGranted(tokens.scope);

  const rec = {
    client_id: clientId,
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token,
    id_token: tokens.id_token,
    expires_at: tokens.expires_at || (Date.now() + (tokens.expires_in || 3600) * 1000),
    scope: tokens.scope || SCOPE_IDENTITY,
    granted: Array.from(granted),
    account: accountOf(claims),
    sub: claims.sub,
    usePlan: usePlan,
    host_id: hid.id
  };
  const put = await host('token_put', { auth: rec });
  if(!put.ok) return { ok:false, reason:'store-failed', reason_es:'No pude guardar la sesión en disco.' };
  SESSION = rec;
  configure({ provider:'chatgpt', model: CHATGPT_MODEL });
  /* If the OS store refused, the secrets are in a 0600 file instead. Saying
     so is not a warning about the app — it is the difference between two
     different promises about where somebody's token now lives. */
  const onDisk = !!put.fellBack;
  if(store && store.usePlan && !usePlan){
    return { ok:true, account: rec.account, usePlan:false, onDisk,
      note:'Entraste, pero no autorizaste a Aurora a usar tu plan de ChatGPT. La sesión sirve sólo para identificarte.' };
  }
  if(onDisk){
    return { ok:true, account: rec.account, usePlan: usePlan, onDisk,
      note:'Tu sesión quedó en un archivo de tu usuario (permisos 0600), no en el almacén de credenciales del sistema: este equipo no tiene uno disponible.' };
  }
  return { ok:true, account: rec.account, usePlan: usePlan, onDisk:false };
}

async function signOut(){
  await host('token_clear');
  SESSION = null;
  configure({ provider:'', model:'' });
  syncConnect();
  push('msg--sys', 'Sistema', 'Cerré la sesión de ChatGPT.');
}

/**
 * Turning plan usage on cannot grant it. It can only ask, and the answer
 * arrives on the next sign-in as a granted scope — so this reports what is
 * actually true instead of what the switch now says.
 */
async function togglePlan(on){
  if(!SESSION){
    return { ok:true, usePlan:false, needsSignIn:true,
      reason_es:'Para usar tu plan de ChatGPT hay que iniciar sesión otra vez y dar ese permiso.' };
  }
  if(SESSION.usePlan === !!on){
    return { ok:true, usePlan: SESSION.usePlan };
  }
  SESSION.usePlan = !!on;
  await host('token_put', { auth: SESSION });
  /* The session on disk is now a preference, not a grant, until the next
     sign-in — so tell the caller that, rather than let it look active. */
  if(on){
    return { ok:true, usePlan:false, pending:true,
      reason_es:'Pedí el permiso. Vuelve a iniciar sesión para que OpenAI lo conceda.' };
  }
  configure({ provider: 'chatgpt' });
  return { ok:true, usePlan:false };
}

/** A valid, unexpired access token — refreshing it if it is about to go. */
async function liveSession(){
  if(!SESSION) return null;
  if(!expiring(SESSION)) return SESSION;
  try {
    const t = await refresh(SESSION);
    SESSION = Object.assign({}, SESSION, {
      access_token: t.access_token,
      refresh_token: t.refresh_token || SESSION.refresh_token,
      expires_at: Date.now() + (t.expires_in || 3600) * 1000
    });
    await host('token_put', { auth: SESSION });
    return SESSION;
  } catch (refreshErr){
    /* A refresh that fails means the grant is gone. Signing the person out
       is more honest than retrying every question and failing every one.
       The reason is kept on the record because it is the only clue to
       whether this was an expired grant or an unreachable provider. */
    SESSION = null;
    SESSION_ERROR = (refreshErr && refreshErr.message) || String(refreshErr);
    return null;
  }
}

/* ---------------------------------------------------------------
   OpenRouter
   --------------------------------------------------------------- */
/**
 * Ask OpenRouter what it has. The key is passed explicitly rather than
 * read from config so that a paste-and-leave gesture can fetch with the
 * key the user just typed before anything has been persisted.
 *
 * @param {string} [apiKey]
 */
async function loadModels(apiKey){
  const r = await fetchModels({ apiKey: apiKey !== undefined ? apiKey : config().openrouterKey });
  MODELS = r.models;
  return r;
}

/**
 * Save a key and prove it, in one gesture.
 *
 * A green tick next to a key the user pasted from a screenshot is worth
 * nothing; the tick here is the result of a real request that a real model
 * answered.
 */
async function connectOpenRouter(key, model){
  await setKey(key);
  if(!key) return { ok:false, reason:'no-key' };
  const test = await testConnection({ apiKey: key, model: model || config().openrouterModel });
  if(test.ok) configure({ provider:'openrouter', model: model || config().openrouterModel });
  else configure({ provider:'', model:'' });
  return test;
}

/** Parse a fragment through the same safe writer the rest of the app uses. */
function htmlToNode(html){
  const doc = new DOMParser().parseFromString('<body>' + html + '</body>', 'text/html');
  const frag = document.createDocumentFragment();
  Array.from(doc.body.childNodes).forEach(n => frag.appendChild(document.importNode(n, true)));
  return frag;
}

/* ---------------------------------------------------------------
   The chat surface
   ---------------------------------------------------------------
   Two states, one line each, and never both at once.

   Disconnected: the ChatGPT button, plus one muted sentence pointing at
   the other way in. That sentence is the ONLY place the chat mentions
   OpenRouter — a chat with two buttons to reach an AI is a chat that has
   to explain which one to use.

   Connected: no button at all. Somebody on OpenRouter was being told
   "también podés usar una clave de OpenRouter" — by an app already
   running on one. One line says who is answering and one quiet link
   changes it.
   --------------------------------------------------------------- */
function connected(){ return !!config().provider; }

function syncConnect(){
  const box = $('#ask-connect');
  if(!box) return;
  const on = connected();
  const c = config();
  box.dataset.on = on ? 'true' : 'false';
  const btn = $('#ask-chatgpt', box);
  if(btn) btn.hidden = !!on;
  /* Hidden whenever a model is answering — including the OpenRouter case,
     where offering the alternative is nonsense. */
  const alt = $('#ask-alt', box);
  if(alt) alt.hidden = !!on;
  const who = $('#ask-who', box);
  if(who) who.hidden = !on;
  const label = $('#ask-who-name', box);
  if(label){
    label.textContent = c.provider === 'chatgpt'
      ? (SESSION && SESSION.account && SESSION.account.email ? SESSION.account.email : 'ChatGPT')
      : c.model;
  }
  const kind = $('#ask-who-kind', box);
  if(kind) kind.textContent = c.provider === 'chatgpt' ? 'ChatGPT' : 'OpenRouter';
}

function connectMarkup(){
  return '<div class="askc" id="ask-connect" data-on="false">' +
    '<button class="chatgpt" type="button" id="ask-chatgpt">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l7.2 3.4v5.3c0 4.3-2.9 8-7.2 9.7-4.3-1.7-7.2-5.4-7.2-9.7V6z"/></svg>' +
      '<span>Continuar con ChatGPT</span>' +
    '</button>' +
    '<span class="askc__alt" id="ask-alt">O con tu propia clave de <button class="link" type="button" id="ask-open-settings">OpenRouter</button>, en Ajustes.</span>' +
    '<span class="askc__who" id="ask-who" hidden>' +
      '<i class="askc__dot" aria-hidden="true"></i>' +
      '<span class="askc__kind" id="ask-who-kind">—</span> · <b id="ask-who-name">—</b>' +
      '<button class="link askc__swap" type="button" id="ask-open-settings-2">cambiar</button>' +
    '</span>' +
  '</div>';
}

/* ---------------------------------------------------------------
   Running a turn
   --------------------------------------------------------------- */
/** A write tool asks through the product, with buttons, not through prose. */
function askConfirm(t, args){
  return new Promise(resolve => {
    const detail = t.name === 'commit_extract'
      ? 'Reemplazar el extracto actual con <b>' + esc(String((args && args.extract_id) || '')) + '</b>.'
      : t.name === 'clear_extract'
      ? 'Borrar todos los movimientos cargados.'
      : 'Recordar el formato de <b>' + esc(String((args && args.bank) || 'ese banco')) + '</b>.';
    const w = push('msg--sys', 'Confirmación', esc('El agente quiere escribir: ') + detail +
      '<div class="msg__act"><button class="link link--acc" type="button" data-ok="1">Sí, hacelo</button>' +
      '<button class="link" type="button" data-no="1">No</button></div>');
    w.querySelector('[data-ok]').addEventListener('click', () => { resolve(true); w.remove(); });
    w.querySelector('[data-no]').addEventListener('click', () => { resolve(false); w.remove(); });
  });
}

/**
 * What actually went wrong, in the app's voice.
 *
 * A model that is not answering is not a bug the user can see, so it has to
 * be a sentence. These are the four that account for nearly every failure on
 * a real key — a free model rate-limited, a key without credit, a model
 * deleted from the catalogue, a key that stopped working — plus the two
 * shapes the loop itself can end in.
 *
 * @param {any} res
 */
function failure(res){
  const st = Number(res.status) || 0;
  const raw = String(res.reason_es || res.reason || '');
  if(res.reason === 'silent'){
    /* The one case that is not the provider's fault, and the one that used to
       be a blank bubble. Say which tool failed and how many times: "the chat
       doesn't work" becomes "find_targets threw, nine times, so I never got
       to answer" — which is a diagnosis and a fix, not an apology. */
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
    if(st === 401) return 'La clave de OpenRouter no la aceptaron. Revisala en Ajustes → Conexión.';
    if(st === 402) return 'La clave de OpenRouter no tiene crédito. Recargala y lo probamos de nuevo.';
    if(st === 403) return 'Esa clave no tiene permiso para usar este modelo.';
    if(st === 404) return 'Ese modelo ya no existe en OpenRouter. Elegí otro en Ajustes → Conexión.';
    if(st === 429) return 'Me rechazaron por límite de uso. Los modelos gratis de OpenRouter andan justos: esperá un momento o elegí otro modelo en Ajustes → Conexión.';
    if(st === 400) return 'OpenRouter no aceptó la consulta: ' + raw + ' Suele pasar cuando el modelo no puede llamar herramientas.';
    if(st >= 500) return 'OpenRouter está con un problema ahora. No es tu clave: probá en un momento.';
    return 'No pude hablar con el modelo: ' + raw;
  }
  return raw || 'No pude responder.';
}

/* ---------------------------------------------------------------
   The transcript, on screen
   ------------------------------------------------------------
   The loop owns the memory and persists it; this only decides how the
   stored turns look when they come back. Both read the same list, so
   the visible history and what the model can recall cannot drift
   apart — which is the failure mode of keeping two copies.
   --------------------------------------------------------------- */

/**
 * Put the stored conversation back on screen, as it was said.
 *
 * @returns {number} how many turns came back
 */
function restoreThread(){
  const rows = loadThread();
  if(!rows.length) return 0;
  restore(rows);
  const log = $('#log');
  if(!log) return rows.length;
  log.replaceChildren();
  for(const r of rows){
    /* `push(cls, who, inner)` — three arguments. Called with two, the text
       landed in the speaker slot and `undefined` was written into the body,
       so every restored message read as "¿en qué gasté más?undefined".

       And the two class names used to be `msg--me` / `msg--ag`, which no
       stylesheet has ever defined: a restored conversation came back with
       the agent's speech set as unstyled body text and the user's question
       with no size at all. The live path writes `msg--u` / `msg--a`, so the
       restored path has to write the same two, or a chat looks like a
       different application after a reload than it did before. */
    push(r.role === 'user' ? 'msg--u' : 'msg--a',
      r.role === 'user' ? 'Vos' : 'Agente',
      mdToHtml(r.content));
  }
  return rows.length;
}

/** Wipe the conversation: the loop's memory and the log on screen. */
function forgetThread(){
  clearMemory();
  const log = $('#log');
  if(log) log.replaceChildren();
}

/**
 * One exchange through the connected provider.
 *
 * Every tool result is narrated as it happens rather than after: an agent
 * that spends eight seconds reading a PDF and then answers is an agent the
 * user assumes has hung.
 */
async function runTurn(text){
  const session = config().provider === 'chatgpt' ? await liveSession() : null;
  if(config().provider === 'chatgpt' && !session){
    say('Tu sesión de ChatGPT venció' + (SESSION_ERROR ? ' (' + esc(SESSION_ERROR) + ')' : '') +
      '. Conectate de nuevo y sigo.', { settings:true });
    SESSION_ERROR = '';
    configure({ provider:'', model:'' });
    syncConnect();
    return;
  }
  const dot = $('#agent-dot'), state = $('#agent-state');
  if(dot) dot.dataset.busy = 'true';
  if(state) state.textContent = 'pensando';
  /* Folded into the top bar there is no transcript to watch, so the pill
     carries the same three signals the panel does: that it is working, and
     what it is working on. One line, replaced by every step. */
  pillBusy('leyendo tu pregunta');
  const res = await ask(text, {
    session: session,
    confirm: askConfirm,
    onStep: ({ call, tool: t, result }) => {
      const name = (t && t.name) || (call && call.name) || 'desconocida';
      pillBusy(result === undefined ? name : (result && result.ok === false ? name + ' · no se pudo' : name));
      if(result === undefined) return;
      const bad = result && result.ok === false;
      /* The name travels even when the registry has no such tool — `t` is
         null there, and a name the model invented is the thing worth
         showing in the log. */
      push('msg--sys', 'Herramienta', esc(name) + ' · ' + (bad ? (result.reason_es || result.reason || 'falló') : 'listo'));
    }
  });
  if(dot) dot.dataset.busy = 'false';
  if(state) state.textContent = 'esperando';
  /* The pill goes idle when the turn is over — unless a sequence this turn
     asked for is still narrating, in which case the label it owns stays. */
  pillBusy('');
  if(!res.ok){
    /* In the agent's voice, because it is the agent's failure and it is the
       one message on this screen that the user will actually act on. */
    say(esc(failure(res)), { settings:true, ask:text });
    return;
  }
  /* The model answers in markdown-ish text with ** for bold. It is agent
     voice, so it goes through the same writer as every other message the
     agent has ever said — the safe one, which parses and strips scripts. */
  say(mdToHtml(res.text));
  /* The loop already persisted the exchange it just made. Writing it here
     as well used to be the only persistence there was, which meant the
     conversation survived exactly when somebody typed into this panel and
     nowhere else. */
}

/** The agent's voice is markdown; the writer is the only thing that turns it into DOM. */
function mdToHtml(text){
  let out = esc(String(text || ''));
  out = out.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  out = out.replace(/(^|\s)\*([^*\n]+)\*/g, '$1<em>$2</em>');
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  return out.replace(/\n{2,}/g, '<br><br>').replace(/\n/g, ' ');
}

/* ---------------------------------------------------------------
   Settings → Conexión
   ------------------------------------------------------------
   Two providers, and they are two different decisions, so they are
   two separate blocks rather than two rows in a list:

   · ChatGPT is a LOGIN. One account, one model, nothing to pick.
     OpenAI does not publish a model menu for this flow, so the
     panel does not invent one — what it shows is the account, the
     scopes that were actually granted, and whether the plan is
     yours to spend.

   · OpenRouter is a KEY. The key is the control; the model list is
     a consequence of it. So the field comes first, at full width,
     with a real label — and the list does not exist until there is
     a key to fetch it with. A picker full of models the user cannot
     run is not a feature, and a hand-written one is worse: it is
     out of date on the day it is written and never admits it.
   --------------------------------------------------------------- */

/** The plan toggle and what it actually grants, stated as granted. */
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

/**
 * ChatGPT — OpenAI.
 *
 * No model control, on purpose. The account IS the access, and the
 * only thing this product asks you to decide is whether the agent
 * may spend your plan on top of that identity.
 */
function chatgptBlock(){
  const acct = SESSION && SESSION.account
    ? (SESSION.account.email || SESSION.account.name || 'cuenta conectada') : null;
  return '<div class="srow srow--stack" id="set-chatgpt-block">' +
    '<div class="srow__k"><div class="srow__l">ChatGPT</div><span class="srow__tag">OpenAI</span></div>' +
    '<div class="srow__d">Iniciá sesión con tu cuenta de OpenAI. No hay modelos para elegir: la cuenta es el acceso y el modelo lo decide la cuenta.</div>' +
    '<div class="srow__c srow__c--block"><div class="sbtnrow">' +
      (SESSION
        ? '<button class="sbtn" type="button" id="set-signout">Cerrar sesión</button>' +
          '<span class="sconn sconn--acct" data-on="true">' + esc(acct || 'cuenta conectada') + '</span>'
        : '<button class="chatgpt chatgpt--sm" type="button" id="set-chatgpt">' +
            '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l7.2 3.4v5.3c0 4.3-2.9 8-7.2 9.7-4.3-1.7-7.2-5.4-7.2-9.7V6z"/></svg>' +
            '<span>Continuar con ChatGPT</span></button>') +
    '</div></div>' +
    (SESSION
      ? '<div class="srow__d srow__d--tight" style="grid-column:1/-1">' +
          '<label class="sswitch"><input type="checkbox" data-plan' + (SESSION.usePlan ? ' checked' : '') +
          ' aria-label="Usar el plan de ChatGPT"><i aria-hidden="true"></i></label> ' +
          '<b>Dejar que el agente use mi plan de ChatGPT.</b> Apagado, sólo usa tu identidad.' +
        '</div>' + scopesLine()
      : '') +
  '</div>';
}

/** The model picker. Rendered only when there is a key to fetch it with. */
function modelsBlock(){
  return '<div class="slist" id="set-or-models">' +
    '<div class="sfld">' +
      '<label class="sfld__l" for="set-or-find">Modelo</label>' +
      '<input id="set-or-find" type="search" placeholder="Buscar por nombre o identificador" autocomplete="off" aria-label="Buscar modelo">' +
    '</div>' +
    '<select id="set-or-model" size="6" aria-label="Modelos de OpenRouter con herramientas"></select>' +
    '<div class="sbtnrow">' +
      '<button class="sbtn sbtn--primary" type="button" id="set-or-test">Probar y usar este modelo</button>' +
      '<button class="sbtn" type="button" id="set-or-more">Actualizar la lista</button>' +
    '</div>' +
  '</div>';
}

/**
 * OpenRouter — a key of your own.
 *
 * The field is the control, so it gets the full column, a real
 * `<label>`, and a line that says where the key ends up. Everything
 * below it exists only once the field has something in it.
 */
function openrouterBlock(){
  const key = config().openrouterKey || '';
  const stored = config().keyStored === true;
  const where = stored
    ? 'Guardada en el almacén de credenciales de este dispositivo. No sale de acá.'
    : 'Sólo queda en memoria mientras la app esté abierta: no hay almacén de credenciales donde guardarla, así que al cerrar se pierde.';
  const note = MODEL_NOTE || (key
    ? (stored
        ? 'Clave guardada. Tocá <b>Actualizar la lista</b> para consultar qué modelos hay.'
        : 'Clave de esta sesión. Tocá <b>Actualizar la lista</b> para consultar qué modelos hay.')
    : 'Sin clave no hay modelos que elegir: la lista se consulta con ella.');
  return '<div class="srow srow--stack" id="set-openrouter-block">' +
    '<div class="srow__k"><div class="srow__l">OpenRouter</div><span class="srow__tag">Clave propia</span></div>' +
    '<div class="srow__d">La alternativa a tu cuenta de OpenAI. Pegá una clave de OpenRouter y el agente responde con el modelo que elijas. Sólo se listan los que saben llamar herramientas.</div>' +
    '<div class="sfld">' +
      '<label class="sfld__l" for="set-or-key">Clave de API</label>' +
      '<input id="set-or-key" type="password" placeholder="sk-or-v1-…" autocomplete="off" spellcheck="false"' +
        (key ? ' value="' + esc(key) + '"' : '') + '>' +
      '<span class="sfld__h">' + where + '</span>' +
    '</div>' +
    '<div class="srow__d srow__d--tight" id="set-or-state" style="grid-column:1/-1">' + note + '</div>' +
    (key ? modelsBlock() : '') +
  '</div>';
}

function settingsMarkup(){
  return '<div class="sgroup" id="set-agent">' +
    '<div class="sgroup__k"><span class="micro">Conexión</span><hr class="rule"></div>' +
    chatgptBlock() +
    '<hr class="ssep">' +
    openrouterBlock() +
  '</div>';
}

/**
 * The picker, filled from what OpenRouter just returned.
 *
 * An empty result renders an explanation, never a fabricated row: a
 * single disabled option that says why is a truthful answer, and a
 * menu of nine hand-written models would be a lie that ages.
 */
function fillModelSelect(q){
  const sel = $('#set-or-model');
  if(!sel) return;
  const want = (sel.value || config().openrouterModel || '') + '';
  const rows = search(MODELS, q);
  if(!rows.length){
    set(sel, '<option value="">— ' + esc(MODELS.length ? 'ningún modelo coincide' : 'todavía no consulté la lista') + '</option>');
    return;
  }
  set(sel, rows.map(m => '<option value="' + esc(m.id) + '"' + (m.id === want ? ' selected' : '') + '>' + esc(modelLabel(m)) + '</option>').join(''));
}

function wireSettingsAgent(){
  /* The signature decides whether a re-render is needed. It includes the
     key, because having a key is what makes the picker exist — but it
     reads `config()`, not the input, so typing never re-renders and a
     half-typed key is never yanked out from under the cursor. */
  const sig = () => ({
    provider: config().provider,
    model: config().model,
    orModel: config().openrouterModel,
    orKey: (config().openrouterKey || '').length ? 1 : 0,
    models: MODELS.length,
    note: MODEL_NOTE,
    session: SESSION
  });
  const render = (body0) => {
    const cur = sig();
    const body = body0 || $('#set-body');
    if(!body) return;
    const host0 = $('#set-agent');
    /* Re-render only this group, so a theme change does not blow away a
       half-typed key, and the other groups keep their scroll position. */
    if(host0 && JSON.stringify(cur) === JSON.stringify(rendered)) return;
    rendered = cur;
    const openKey = $('#set-or-key') ? $('#set-or-key').value : (config().openrouterKey || '');
    const q = $('#set-or-find') ? $('#set-or-find').value : '';
    /* FIRST, not last: whether the agent has a model at all is the first
       thing to settle, above a question about which colour it is. */
    if(host0) host0.replaceWith(htmlToNode(settingsMarkup()));
    else body.insertBefore(htmlToNode(settingsMarkup()), body.firstChild);
    const key = $('#set-or-key');
    if(key) key.value = openKey;
    fillModelSelect(q);
    bind();
  };
  let rendered = null;

  const startChatGPT = async () => {
    push('msg--sys', 'Sistema', 'Abriendo el navegador…');
    const r = await signIn();
    if(!r.ok){ push('msg--sys', 'Sistema', esc(r.reason_es || 'No pude completar el inicio de sesión.')); return; }
    push('msg--sys', 'Sistema', 'Conectado' + (r.account && r.account.email ? ' como <b>' + esc(r.account.email) + '</b>' : '') + '.');
    /* Signed in, but the person declined to let the app spend their plan.
       They asked for that permission and did not get it — say so instead of
       reporting a success that quietly does less than they expected. */
    if(r.note) push('msg--sys', 'Sistema', esc(r.note));
    render(); syncConnect();
  };

  /**
   * Bring the picker into the panel when it materialises.
   *
   * Six rows land ~230px below the key field, which on a laptop panel is
   * past the bottom edge — so pasting a key and looking away appears to do
   * nothing at all. Scrolled by assignment rather than `scrollIntoView`,
   * which moves the whole page and is the one call that breaks an embedded
   * preview.
   */
  const revealPicker = () => {
    const panel = document.querySelector('.settings__panel');
    const sel = $('#set-or-model');
    if(!panel || !sel) return;
    const p = panel.getBoundingClientRect();
    const s = sel.getBoundingClientRect();
    const over = s.bottom - (p.bottom - 16);
    if(over <= 0) return;
    panel.scrollTop += over + 16;
  };

  /** Ask OpenRouter what it has, and say what came back — or what didn't. */
  const refreshList = async (key0) => {
    MODEL_NOTE = 'Consultando la lista en OpenRouter…';
    render();
    const r = await loadModels(key0);
    /* The free tier is the part people look for first and it is the part
       that used to be silently missing, so the count is stated rather than
       left to be discovered by scrolling. */
    let gratis = '';
    if(r.models){
      const n = r.models.filter(m => m.free).length;
      if(n) gratis = ', ' + n + ' gratis';
    }
    MODEL_NOTE = r.live
      ? r.total + ' modelos con herramientas' + gratis + ', consultados ahora en OpenRouter.'
      : 'No pude consultar la lista (' + (r.reason || 'sin red') + '). No hay una lista de reserva: la que veas sale de OpenRouter.';
    fillModelSelect($('#set-or-find') ? $('#set-or-find').value : '');
    render();
    revealPicker();
    return r;
  };

  const bind = () => {
    const cg = $('#set-chatgpt');
    if(cg) cg.addEventListener('click', startChatGPT);
    const so = $('#set-signout');
    if(so) so.addEventListener('click', async () => { await signOut(); render(); });
    const plan = $('#set-agent [data-plan]');
    if(plan) plan.addEventListener('change', async () => {
      /* Ask, then say what came back. The switch cannot grant anything —
         OpenAI does that on the next sign-in — so telling the user it is
         already permitted is a claim nobody verified. */
      const r = await togglePlan(plan.checked);
      push('msg--sys', 'Sistema', esc(r.reason_es || (plan.checked
        ? 'El agente puede usar tu plan de ChatGPT. Se aplica en la próxima pregunta.'
        : 'Vuelvo a identidad solamente: tu plan de ChatGPT no se toca.')));
      if(r.needsSignIn || r.pending) render();
    });

    /* The key IS the control, so leaving the field is what commits it —
       and that is also the moment the list becomes fetchable. One gesture:
       paste, click away, and the picker appears underneath with whatever
       OpenRouter has today. */
    const keyIn = $('#set-or-key');
    if(keyIn) keyIn.addEventListener('blur', async () => {
      const v = keyIn.value.trim();
      if(!v || v === (config().openrouterKey || '')) return;
      await setKey(v);
      render();
      await refreshList(v);
    });

    const more = $('#set-or-more');
    if(more) more.addEventListener('click', () => refreshList(config().openrouterKey));

    const find = $('#set-or-find');
    if(find) find.addEventListener('input', () => fillModelSelect(find.value));

    const test = $('#set-or-test');
    if(test) test.addEventListener('click', async () => {
      const keyIn0 = $('#set-or-key');
      const key = keyIn0 ? keyIn0.value.trim() : '';
      if(!key){ MODEL_NOTE = 'Falta la clave.'; render(); return; }
      await setKey(key);
      render();
      /* No model picked and there is a list to pick from: the cheapest one
         is the honest default, and the test will say if it is wrong. */
      const sel0 = $('#set-or-model');
      let model = sel0 ? sel0.value : '';
      if(!model && MODELS.length) model = MODELS[0].id;
      if(!model){ MODEL_NOTE = 'Elegí un modelo primero.'; render(); return; }
      MODEL_NOTE = 'Probando ' + model + '…';
      render();
      const r = await connectOpenRouter(key, model);
      MODEL_NOTE = r.reason_es || (r.ok ? 'Conectado.' : 'No pude conectar.');
      syncConnect(); render();
    });
  };

  /* `load()` reads localStorage and returns nothing, so the async part is
     the session lookup and the model catalogue — not the config. */
  (async () => {
    load();
    SESSION = await sessionState();
    if(SESSION && SESSION.client_id && !config().provider) configure({ provider:'chatgpt' });
    await loadModels();
    render();
  })();
  render();
  return render;
}

/**
 * Put the connect block in the composer and keep it in sync.
 *
 * One button, and it is only ever this one: the branding rules for that
 * sign-in allow no other label, and a chat with two ways to reach an AI is
 * a chat that has to explain which one to use.
 */
function mountConnect(){
  const form = $('#ask');
  if(!form) return;
  const old = $('#ask-connect');
  if(old) old.remove();
  /* Above the box, not between the box and the suggestions. Reading order
     is: who is answering, then where you ask, then what else you could ask.
     Squeezed under the field it looked like a caption for the input — and it
     moved the field down the panel for no reason. */
  form.insertBefore(htmlToNode(connectMarkup()), $('.ask__box', form) || null);

  const cg = $('#ask-chatgpt');
  if(cg) cg.addEventListener('click', async () => {
    push('msg--sys', 'Sistema', 'Abriendo el navegador…');
    const r = await signIn();
    if(!r.ok){ push('msg--sys', 'Sistema', esc(r.reason_es || 'No pude completar el inicio de sesión.')); syncConnect(); return; }
    push('msg--sys', 'Sistema', 'Conectado' + (r.account && r.account.email ? ' como <b>' + esc(r.account.email) + '</b>' : '') + '. Ya podés preguntarme lo que quieras.');
    if(r.note) push('msg--sys', 'Sistema', esc(r.note));
    syncConnect();
  });
  const os = $('#ask-open-settings');
  const os2 = $('#ask-open-settings-2');
  [os, os2].forEach(b => { if(b) b.addEventListener('click', async () => {
    const mod = await import('../../app/settings.js');
    mod.open();
  }); });
  syncConnect();
}

export { SESSION, connectOpenRouter, connectMarkup, fillModelSelect, forgetThread, loadModels, mdToHtml, mountConnect, restoreThread, runTurn, settingsMarkup, signIn, signOut, syncConnect, togglePlan, wireSettingsAgent };
