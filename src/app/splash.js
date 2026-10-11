import { planGranted } from '../agent/sdk/oauth.js';
import { haveHost } from '../agent/sdk/bridge.js';
import { sessionState, signIn } from '../agent/sdk/ui.js';
import { $ } from '../util/dom.js';
import { esc, set } from '../dom/writer.js';
import { log } from '../util/log.js';

/* ================================================================
   BIENVENIDA — la puerta de la primera instalación
   ------------------------------------------------------------
   El agente no puede leer un solo documento sin una cuenta de
   OpenAI. Eso es una condición del producto, no una preferencia, y
   una app que abre en un formulario vacío la esconde: la persona
   descubre el requisito cuando algo falla.

   Tres reglas, y ninguna es negociable:

   1 · Sólo con host. En un navegador no hay inicio de sesión que
       ofrecer: pedir una cuenta que después no se puede usar sería
       una mentira, y por eso el servidor de desarrollo —que es un
       navegador sin host— no la muestra.
   2 · La decisión se recuerda. Quien eligió seguir sin conectar la
       IA no la ve otra vez en cada arranque.
   3 · Lo que pasa, se dice en la pantalla. Un inicio de sesión que
       espera, un navegador que no abrió y un error de OpenAI son
       tres estados distintos, y la persona necesita el paso que
       sigue en los tres.
   ================================================================ */

const KEY = 'av.onboarding';

/** @returns {{answered?: string, at?: number}} */
function remembered(){
  try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; }
  catch { return {}; }
}
function remember(answer){
  try { localStorage.setItem(KEY, JSON.stringify({ answered: answer, at: Date.now() })); }
  catch { /* sin almacenamiento la bienvenida vuelve: es el lado seguro */ }
}
export function forget(){ try { localStorage.removeItem(KEY); } catch { /* nada que borrar */ } }

/** El texto de un estado, con la dirección de autorización como enlace
 *  cuando el navegador no llegó a abrirse. Sin ese enlace, un error de
 *  apertura no tiene salida. */
function withLink(text){
  const url = String(text || '').match(/https?:\/\/[^\s"'<>]+/);
  if(!url) return esc(text);
  const [before, after] = String(text).split(url[0]);
  return esc(before) + '<a href="' + esc(url[0]) + '" target="_blank" rel="noopener">' + esc(url[0]) + '</a>' + esc(after);
}

const SPLASH = {
  /** @type {'ready'|'working'|'error'|'connected'} */
  state: 'ready',
  /** Por qué se abrió, para la prueba y para el registro. */
  reason: '',
  async boot(){
    /* Un navegador sin host no tiene a quién pedirle una sesión. */
    if(!await haveHost()) return { shown:false, reason:'no-host' };
    const session = await sessionState();
    const connected = !!session?.authenticated && planGranted(session.scope);
    if(connected){
      remember('connected');
      SPLASH.reason = 'connected';
      log('bienvenida', 'sesión ya conectada · ' + (session.account?.email || 'cuenta'));
      return { shown:false, reason:'connected' };
    }
    if(remembered().answered === 'skipped'){ SPLASH.reason = 'skipped'; return { shown:false, reason:'skipped' }; }
    const reason = session?.authenticated ? 'missing-plan' : 'first-install';
    SPLASH.reason = reason;
    SPLASH.open(reason);
    return { shown:true, reason };
  },
  /** @param {'first-install'|'missing-plan'} reason */
  open(reason){
    SPLASH.reason = reason;
    const root = $('#splash'); if(!root) return false;
    root.dataset.open = 'true';
    root.dataset.reason = reason;
    $('#splash-login-lbl').textContent = reason === 'missing-plan'
      ? 'Autorizar el uso de tu plan'
      : 'Continuar con ChatGPT';
    SPLASH.say(reason === 'missing-plan'
      ? 'Tu cuenta está conectada, pero falta autorizar el uso de la IA. Sin ese permiso el agente no puede leer ni responder.'
      : '', 'busy');
    $('#splash-login')?.focus();
    log('bienvenida', 'abierta · ' + reason);
    return true;
  },
  /** @param {string} text @param {'busy'|'error'|'ok'|''} [tone] */
  say(text, tone){
    const node = $('#splash-state'); if(!node) return;
    set(node, text ? withLink(text) : '');
    if(tone) node.dataset.tone = tone; else delete node.dataset.tone;
  },
  close(){
    const root = $('#splash'); if(!root) return;
    root.dataset.open = 'false';
    SPLASH.say('');
  },
  /** El único camino que conecta. Los estados se ven en la pantalla. */
  async connect(){
    if(SPLASH.state === 'working') return { ok:false, reason:'busy' };
    SPLASH.state = 'working';
    const button = /** @type {HTMLButtonElement} */ ($('#splash-login'));
    const label = $('#splash-login-lbl');
    const previous = label.textContent;
    button.disabled = true;
    label.textContent = 'Esperando autorización…';
    SPLASH.say('Abrí el navegador y autorizá a Aurora. Esta pantalla sigue sola cuando vuelvas.', 'busy');
    let result;
    try {
      result = await signIn();
    } catch (error){
      result = { ok:false, reason:'failed', reason_es:(error instanceof Error ? error.message : String(error)) };
    }
    button.disabled = false;
    label.textContent = previous;
    if(result?.ok){
      SPLASH.state = 'connected';
      remember('connected');
      SPLASH.say('Cuenta conectada. Aurora ya puede leer tus extractos.', 'ok');
      log('bienvenida', 'conectada · ' + (result.account?.email || ''));
      setTimeout(() => SPLASH.close(), 900);
      return result;
    }
    SPLASH.state = 'error';
    SPLASH.say(result?.reason_es || 'No pude completar el inicio de sesión.', 'error');
    log('bienvenida', 'error · ' + (result?.reason || 'desconocido'));
    return result;
  },
  /** Seguir sin la IA: la decisión se recuerda y la app sigue abierta. */
  skip(){
    remember('skipped');
    SPLASH.close();
    log('bienvenida', 'seguir sin conectar la IA');
    return { ok:true, skipped:true };
  }
};

/** El estado del arranque, para la prueba y para el reporte. */
export function splashState(){
  const root = $('#splash');
  return {
    open: root?.dataset.open === 'true',
    state: SPLASH.state,
    reason: SPLASH.reason,
    text: $('#splash-state')?.textContent || '',
    tone: $('#splash-state')?.dataset.tone || '',
    answered: remembered().answered || '',
    login: $('#splash-login-lbl')?.textContent || ''
  };
}
export function wireSplash(){
  $('#splash-login')?.addEventListener('click', () => void SPLASH.connect());
  $('#splash-skip')?.addEventListener('click', () => SPLASH.skip());
  /* Una sesión que llega por otro camino —Ajustes, el compositor— cierra la
     bienvenida: dos puertas abiertas para lo mismo es una de más. */
  window.addEventListener('av:session', event => {
    const session = /** @type {CustomEvent} */ (event).detail;
    if(!session?.authenticated || !planGranted(session.scope)) return;
    remember('connected');
    if($('#splash')?.dataset.open === 'true') SPLASH.close();
  });
}
export { SPLASH };
