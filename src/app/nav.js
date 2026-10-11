import { VIEWS, VLAB } from '../agent/places.js';
import { redrawAll } from './redraw.js';
import { savePrefs } from './wire.js';
import { TX } from '../data/state.js';
import { fitCanvas } from '../gl/core.js';
import { Spot } from '../spot/spot.js';
import { $, $$ } from '../util/dom.js';
import { log } from '../util/log.js';
import { renderOrbita } from '../views/orbita.js';
import { renderPulso } from '../views/pulso.js';
import { renderRegistro } from '../views/registro.js';
/* APP/NAV */











/* ================================================================
   18 · WIRING
   ================================================================ */
function go(view, o){
  o = o || {};
  if(VIEWS.indexOf(view) < 0) return;
  const same = TX.view === view;
  TX.view = view;
  VIEWS.forEach(v => {
    const el = $('#view-' + v);
    el.dataset.active = String(v === view);
    /* A ledger commit can refresh the view without navigating anywhere.
       Replaying the entrance animation on that same screen looked like an
       F5 even though only the data had changed. Animate only arrivals; data
       redraws now keep the reader's place and let the charts settle in place. */
    if(v === view && !same){ delete el.dataset.enter; void el.offsetWidth; el.dataset.enter = 'true'; }
    else delete el.dataset.enter;
  });
  $$('.rail__btn[data-nav]').forEach(b => {
    if(b.dataset.nav === view) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
  });
  $('#topbar-title').textContent = VLAB[view];
  /* The reading you were on, not the data: persisting here used to rewrite
     every movement you have loaded, which is a re-encryption of half a
     megabyte on each click, and it made "Borrar" unable to stay deleted. */
  savePrefs();
  /* Arrive at the top of the new screen, every time — landing mid-paragraph
     is the fastest way to make navigation feel broken. */
  if(!same || o.top) $('#main').scrollTo({ top: 0, left: 0, behavior: o.silent ? 'auto' : 'smooth' });
  if(view === 'pulso') renderPulso();
  else if(view === 'orbita') renderOrbita();
  else renderRegistro();
  /* A halo pointing into the screen you just left has nothing left to
     encircle. Uno que todavía está llegando a su destino no: cuando el halo
     pide viajar para alcanzar un objetivo, apagarlo acá lo mata antes de
     encenderse. */
  if(Spot.live && !Spot.anyVisible() && !Spot.revealing) Spot.stop();
  requestAnimationFrame(() => { fitCanvas($('#veil')); redrawAll(); });
  setTimeout(() => Spot.sync(), 60);
  /* Every navigation is logged with the reason it was requested, because
     "it goes to the wrong screen" is only diagnosable if the screens the
     app actually visited are on record. */
  log('nav', view + (same ? ' (same)' : '') + (o.from ? ' from=' + o.from : '') +
    ' · halo=' + (Spot.live ? 'live' : 'idle'));
}
/* La ingesta es un cajón, no una pantalla: la app abre en Pulso y el extracto
   está a un clic desde cualquier lado. También se acepta soltar el archivo en
   cualquier punto de la ventana. */
export { go };
