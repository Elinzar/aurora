import { push } from '../agent/places.js';
import { P, chatName, syncChatName } from './prefs.js';
import { redrawAll } from './redraw.js';
import { TX, reindex } from '../data/state.js';
import { esc, set } from '../dom/writer.js';
import { day0, n0 } from '../format.js';
import { Veil } from '../gl/veil.js';
import { go } from './nav.js';
import { renderIntake } from './intake.js';
import { Spot } from '../spot/spot.js';
import { $, $$, readTokens, setMotion } from '../util/dom.js';
import { put as writeStore } from '../util/store.js';
import { erase, state as vaultState } from './vault.js';
/* ================================================================
   SETTINGS
   ------------------------------------------------------------
   A setting here is not decoration: every row in this dialog
   changes something the app actually does, and the two that reach
   into WebGL go through readTokens() so the DOM and the charts
   change in the same frame.
   ================================================================ */













const KEY = 'av.settings';
const SCHEMA = {
  theme:    { def:'dark',   opts:['auto','dark','light'] },
  accent:   { def:'gold',   opts:['gold','jade','cobalt'] },
  density:  { def:'roomy',  opts:['roomy','compact'] },
  motion:   { def:'full',   opts:['full','calm'] },
  notes:    { def:true,     opts:[true,false] },
  autoPoint:{ def:false, opts:[true,false] },
  name:{ def:'', opts:null },
  navigation:{ def:'button', opts:['auto','soft','button','off'] },
  tourStart:{ def:'auto', opts:['auto','button'] },
  tourFinish:{ def:'auto', opts:['auto','manual'] },
  tourPace:{ def:8000, opts:[4000,8000,15000] }
};
const SET = {};
/** The agent narrates a setting change; the dialog owns the key.
 *  @type {(key?: any) => void} */
let onChange = () => {};
let media = null;

function load(){
  /** @type {Record<string, any>} */
  let d = {};
  try { d = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { d = {}; }
  /* Los tres valores viejos (2400 · 3600 · 5400) quedaron guardados en cada
     instalación que tocó el control. Los tres resultaron cortos: no alcanzaban
     para leer la anotación. Cada uno se mueve al valor nuevo que ocupa su
     lugar —ágil, normal y pausado— y no al default, así que el que había
     elegido "pausado" sigue en el más largo de los tres. */
  const PACE_MIGRATION = { 2400: 4000, 3600: 8000, 5400: 15000 };
  if(PACE_MIGRATION[d.tourPace]) d.tourPace = PACE_MIGRATION[d.tourPace];
  for(const k in SCHEMA){
    const o = SCHEMA[k].opts;
    SET[k] = !o ? String(d[k] || '').trim().slice(0,60) : o.indexOf(d[k]) >= 0 ? d[k] : SCHEMA[k].def;
  }
}
function persist(){ writeStore(KEY, SET); }
function resolvedTheme(){ return SET.theme === 'auto' ? (media && media.matches ? 'light' : 'dark') : SET.theme; }

/* ---------------------------------------------------------------
   Apply — one entry point. Anything that changes how the product
   looks runs readTokens() once here, then repaints the field and the
   visible charts. Doing it per-setting would mean three code paths
   to keep honest.
   --------------------------------------------------------------- */
function apply(repaint){
  const root = document.documentElement;
  root.dataset.theme = resolvedTheme();
  root.dataset.accent = SET.accent;
  root.dataset.density = SET.density;
  root.dataset.motion = SET.motion;
  /* The OS preference is a floor: "full" here never overrides a system that
     already asked for less movement. The rule lives in setMotion(). */
  setMotion(SET.motion);
  /* Publish the two facts the agent and the spotlight read. */
  Object.assign(P, SET);
  syncChatName();
  readTokens();
  if(repaint !== false){ Veil.theme(); redrawAll(); }
}
function set_(key, val){
  if(SET[key] === val) return;
  SET[key] = val; persist(); apply(); sync(); onChange(key);
  window.dispatchEvent(new Event('av:preferences'));
}

/* ---------------------------------------------------------------
   Data: what the app is actually holding. The settings dialog is
   also the only honest place to say what is stored on the device.
   --------------------------------------------------------------- */
function dataBlock(){
  const ds = TX.txns.length ? TX.txns.map(t => t.date.getTime()) : [Date.now()];
  const lo = DF_S_SHORT.format(new Date(Math.min.apply(null, ds)));
  const hi = DF_S_SHORT.format(new Date(Math.max.apply(null, ds)));
  return '<div class="sdata">' +
    '<div><div class="k">Movimientos</div><div class="v">' + n0(TX.txns.length) + '</div></div>' +
    '<div><div class="k">Cuentas</div><div class="v">' + esc(TX.accounts.join(' · ') || '—') + '</div></div>' +
    '<div><div class="k">Monedas</div><div class="v">' + esc(TX.currencies.join(' + ') || '—') + '</div></div>' +
    '<div><div class="k">Periodo</div><div class="v">' + lo + ' → ' + hi + '</div></div>' +
    '<div><div class="k">Origen</div><div class="v">' + esc(TX.source || '—') + '</div></div>' +
    '<div><div class="k">Cifrado</div><div class="v">' + vaultLine() + '</div></div>' +
    '</div>';
}
/* What the app is ACTUALLY doing, said out loud. "Guardado en este
   dispositivo" was true and useless: it reads the same whether the bytes on
   disk are sealed with a key from the OS keystore or sitting in cleartext in
   `localStorage`. This says which one it is, and when it is neither, says
   that too rather than implying a protection that is not there. */
function vaultLine(){
  const s = vaultState();
  if(s.mode === 'host' && s.protected) return 'bóveda del sistema · ' + esc(s.where);
  if(s.mode === 'browser') return 'clave del navegador · no exportable';
  return '<b style="color:var(--neg)">sin cifrar</b> · ' + esc(s.where) +
    (s.reason ? ' · ' + esc(s.reason) : '');
}
const DF_S_SHORT = new Intl.DateTimeFormat('es-UY', { day:'2-digit', month:'2-digit', year:'2-digit' });

function exportCsv(){
  const head = 'fecha;concepto;categoria;cuenta;moneda;importe';
  /* `String(Math.round(t.amt))` used to sit in this line too. The app stopped
     rounding on the way IN — a bank statement says `-9973,47`, not `-9973` —
     so rounding on the way OUT drops the same cents the user just got back, in
     a file whose whole purpose is to be the portable copy of their data.

     Two decimals with a dot: unambiguous with a `;` separator, and it is the
     form the app's own `parseNum` reads back, so an export is a round trip
     rather than a lossy summary. */
  const rows = TX.txns.map(t => [DF_S_ISO.format(day0(t.date)), t.desc, t.cat, t.acct, t.cur, t.amt.toFixed(2)]
    .map(v => '"' + String(v).replace(/"/g, '""') + '"').join(';'));
  const blob = new Blob(['﻿' + [head].concat(rows).join('\r\n')], { type:'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = (TX.demo ? 'aurora-demo' : 'aurora-extracto') + '.csv';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const DF_S_ISO = new Intl.DateTimeFormat('en-CA', { year:'numeric', month:'2-digit', day:'2-digit' });

async function clearData(reload){
  /* Erase the app's private records together on a full reset. A ledger-only
     clear from the agent keeps reusable preferences and statement profiles;
     the settings reset also removes those learned memories. */
  await erase('extract');
  await erase('thread');
  await erase('chats');
  await erase('maps');
  await erase('extracts');
  if(reload !== false) await erase('agent-memory');
  window.dispatchEvent(new Event('av:data-cleared'));
  TX.txns = []; TX.loaded = false; TX.source = ''; TX.demo = false;
  if(reload === false){
    /* The agent clearing the extract is not the user throwing the app away:
       a reload here would take the conversation with it. The button keeps
       the reload because a reload is what actually resets a fresh install. */
    reindex(); renderIntake(); go('pulso');
    return { cleared:true };
  }
  close();
  location.reload();
}
/* Awaited before the reload: erasing four sealed records takes a tick, and a
   reload that beat the erase would restore what the user just deleted. */
async function resetData(){ await clearData(); }

/* ---------------------------------------------------------------
   The panel
   --------------------------------------------------------------- */
/* `srow`, no `row`: un helper genérico llamado row choca con la variable
   local que usan los módulos de gráficos para el nodo que insertan, y el
   conflicto se descubre en runtime, no al compilar. */
function srow(label, desc, control){
  return '<div class="srow"><div class="srow__l">' + esc(label) + '</div>' +
         '<div class="srow__d">' + desc + '</div>' +
         '<div class="srow__c">' + control + '</div></div>';
}
function segCtl(key, labels){
  return '<div class="sseg" role="group" data-set="' + key + '">' + labels.map(([v, t, dot]) =>
    '<button type="button" data-v="' + v + '" aria-pressed="' + (SET[key] === v) + '">' +
    (dot ? '<i aria-hidden="true"></i>' : '') + t + '</button>').join('') + '</div>';
}
function sw(key, label){
  return '<label class="sswitch"><input type="checkbox" data-sw="' + key + '"' + (SET[key] ? ' checked' : '') +
    ' aria-label="' + esc(label) + '"><i aria-hidden="true"></i></label>';
}
function render(){
  set($('#set-body'),
    '<div class="sgroup"><div class="sgroup__k"><span class="micro">Apariencia</span><hr class="rule"></div>' +
    srow('Tema', 'El campo, los gráficos y el halo cambian juntos. <b>Automático</b> sigue al sistema.',
      segCtl('theme', [['auto','Auto'],['dark','Oscuro'],['light','Claro']])) +
    srow('Acento', 'Un solo color con agencia: la acción principal, la palanca y el canal del agente. Cambiarlo recolorea todo lo que el agente señala.',
      segCtl('accent', [['gold','Oro',1],['jade','Jade',1],['cobalt','Cobalto',1]])) +
    srow('Densidad', 'Compacta junta las filas del registro y los cargos recurrentes. No toca los tamaños de texto: la jerarquía se mide en pixeles, no en densidad.',
      segCtl('density', [['roomy','Cómoda'],['compact','Compacta']])) +
    '</div>' +

    '<div class="sgroup"><div class="sgroup__k"><span class="micro">Comportamiento</span><hr class="rule"></div>' +
    srow('Tu nombre', 'Usa tu nombre de OpenAI; podés cambiarlo. Vacío vuelve al nombre de la cuenta o Tu.', '<input class="sinput" id="set-name" maxlength="60" value="' + esc(SET.name || (chatName() === 'Tu' ? '' : chatName())) + '" placeholder="Tu" aria-label="Tu nombre">') +
    srow('Intervención en pantalla', 'Automática navega y señala; suave señala lo visible sin mover la pantalla; botón espera tu clic; desactivada responde sólo en el chat.', segCtl('navigation', [['auto','Auto'],['soft','Suave'],['button','Botón'],['off','No']])) +
    srow('Inicio de recorridos', 'Los recorridos empiezan solos o esperan un botón en el chat.', segCtl('tourStart', [['auto','Auto'],['button','Botón']])) +
    srow('Final de recorridos', 'Avanzar y terminar solos, o recorrer con las flechas.', segCtl('tourFinish', [['auto','Auto'],['manual','Manual']])) +
    srow('Ritmo del recorrido', 'Tiempo de lectura por paso: lo que dura el halo sobre cada lugar antes de pasar al siguiente. Se cuenta desde que el paso quedó encuadrado, así que el viaje entre vistas no se come la lectura.', segCtl('tourPace', [[4000,'Ágil'],[8000,'Normal'],[15000,'Pausado']])) +
    srow('Anotaciones', 'La explicación que escribe al lado de lo que señala. Apagada, el halo sigue encerrando y sólo queda el marco.',
      sw('notes', 'Mostrar anotaciones al señalar')) +
    '</div>' +

    '<div class="sgroup"><div class="sgroup__k"><span class="micro">Datos</span><hr class="rule"></div>' +
    '<div class="srow"><div class="srow__l">Lo que hay en este dispositivo</div>' +
    '<div class="srow__c"><div class="sbtnrow">' +
    '<button class="sbtn" type="button" id="set-export">Descargar CSV</button>' +
    '<button class="sbtn sbtn--danger" type="button" id="set-reset">Borrar</button>' +
    '</div></div>' + dataBlock() +
    '<div class="srow__d" style="grid-column:1/-1;margin-top:14px">Los archivos se leen en este dispositivo. Al conversar, Aurora envía a OpenAI tu pregunta y los datos necesarios para responder. El extracto y las conversaciones quedan cifrados aquí: ' +
    (vaultState().mode === 'host'
      ? 'la clave vive en el almacén de credenciales del sistema y nunca entra a la página.'
      : vaultState().mode === 'browser'
        ? 'la clave es del navegador y <b>no se puede exportar</b>, así que ningún script puede leerla.'
        : 'en este runtime no hay dónde guardar una clave, así que <b>no se guarda nada</b>: queda sólo en memoria hasta que cierres.') +
    ' <b>Borrar</b> elimina el extracto cifrado y la conversación.</div>' +
    '</div>' +

    '<div class="sgroup"><div class="sgroup__k"><span class="micro">Atajos</span><hr class="rule"></div>' +
    '<div class="keys">' +
    '<div><kbd>⌘K</kbd><span>abrir el agente</span></div>' +
    '<div><kbd>⌘,</kbd><span>abrir ajustes</span></div>' +
    '<div><kbd>← →</kbd><span>recorrido, paso a paso</span></div>' +
    '<div><kbd>Esc</kbd><span>terminar el recorrido</span></div>' +
    '</div></div>');

  $('#set-body').addEventListener('click', e => {
    const b = e.target.closest('.sseg button'); if(!b) return;
    const key = b.closest('.sseg').dataset.set;
    set_(key, key === 'tourPace' ? Number(b.dataset.v) : b.dataset.v);
  });
  $('#set-body').addEventListener('change', e => {
    const i = e.target.closest('[data-sw]'); if(!i) return;
    set_(i.dataset.sw, i.checked);
  });
  $('#set-name')?.addEventListener('change', event => set_('name', event.target.value.trim().slice(0,60)));
  const ex = $('#set-export'); if(ex) ex.addEventListener('click', exportCsv);
  const rs = $('#set-reset'); if(rs) rs.addEventListener('click', () => { resetData(); });
  /* The connection group goes FIRST, above Apariencia. Whether the agent
     can answer at all is a bigger question than which colour it is, and it
     used to be the last thing in a 4000-pixel scroll — which is the same as
     not being there. */
  if(extend_) extend_($('#set-body'));
}
function sync(){
  $$('#set-body .sseg').forEach(g => $$('button', g).forEach(b => b.setAttribute('aria-pressed', String(SET[g.dataset.set] === b.dataset.v))));
  $$('#set-body [data-sw]').forEach(i => { i.checked = !!SET[i.dataset.sw]; });
}

let open_ = false;
/* A seam for the agent's own group. settings.js owns the dialog and the
   Apariencia / Comportamiento / Datos / Atajos groups; the SDK adds a fifth
   of its own and re-renders itself when a connection changes. Registering it
   here is better than the SDK reaching into #set-body, and better than the
   dialog importing the SDK: this way the panel has no idea the agent exists.
   The render function takes the body to prepend into, so the SDK decides its
   own position in the dialog without this file knowing what it contains. */
let extend_ = null;
function extend(fn){ extend_ = fn; }
function open(){
  if(open_) return;
  open_ = true;
  /* No se apaga un halo que está llegando a los ajustes: abrir este diálogo
     es, a veces, exactamente el camino para señalar algo de adentro. */
  if(!Spot.revealing) Spot.stop();
  render();
  $('#settings').dataset.open = 'true';
  setTimeout(() => { const f = $('#set-body button, #set-body input'); if(f) f.focus({ preventScroll: true }); }, 40);
}
function close(){ open_ = false; $('#settings').dataset.open = 'false'; }
function toggle(){ if(open_) close(); else open(); }
function isOpen(){ return open_; }

function wireSettings(){
  media = window.matchMedia('(prefers-color-scheme: light)');
  if(media.addEventListener) media.addEventListener('change', () => { if(SET.theme === 'auto'){ apply(); } });
  load(); apply(false);
  /* El cuerpo del diálogo se construye al arrancar, no la primera vez que se
     abre. Sus controles son superficie del producto: el agente tiene que
     poder verlos y señalarlos sin que la persona abra el panel primero, y
     abrir un diálogo con el cuerpo vacío era un fotograma en blanco. */
  render();
  $('#btn-settings').addEventListener('click', toggle);
  $('#set-close').addEventListener('click', close);
  $('#set-scrim').addEventListener('click', close);
  /* Esc cierra el diálogo y devuelve el foco al botón que lo abrió: un panel
     modal que se cierra y te deja el foco en el <body> es un panel del que
     hay que salir con el mouse. */
  window.addEventListener('keydown', e => {
    if(e.key !== 'Escape' || !open_) return;
    close();
    const b = $('#btn-settings'); if(b) b.focus();
  });
  /* An accent or a theme change is worth saying out loud: the agent is the
     product's narrator, and silently restyling the screen it just explained
     is exactly the kind of thing that erodes trust in the numbers. */
  onChange = (key) => {
    if(key === 'theme' || key === 'accent'){
      push('msg--sys', 'Sistema', 'Estilo actualizado: <b>' + esc(themeLabel()) + '</b>. Los gráficos se repintaron con los mismos valores.');
    }
  };
}
function themeLabel(){
  return (SET.theme === 'auto' ? 'automático · ' + resolvedTheme() : SET.theme === 'dark' ? 'oscuro' : 'claro') +
    ' · acento ' + SET.accent;
}
export { DF_S_ISO, DF_S_SHORT, SCHEMA, SET, apply, clearData, close, exportCsv, extend, isOpen, load, open, resetData, segCtl, set_, srow, toggle, wireSettings };
