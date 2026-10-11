import { answer } from './agent/answer.js';
import * as ATTACH from './agent/sdk/attach.js';
import * as SEQ from './agent/sdk/sequence.js';
import * as SDK from './agent/sdk/index.js';
import { say } from './agent/places.js';
import { go } from './app/nav.js';
import { DENS } from './charts/density.js';
import { redrawAll } from './app/redraw.js';
import { SET } from './app/settings.js';
import { SPLASH, init, save, savePrefs, splashState } from './app/wire.js';
import * as GEOM from './app/console.js';
import * as VAULT from './app/vault.js';
import { stage } from './charts/anim.js';
import { ringAt, ringGeom } from './charts/rings.js';
import { analyse, recurrences } from './data/analytics.js';
import { TX } from './data/state.js';
import { Halo } from './gl/halo.js';
import { Veil } from './gl/veil.js';
import { Spot } from './spot/spot.js';
import { AN, INS, REC } from './views/pulso.js';
import { FILT, openDrill } from './views/registro.js';
import * as LOG from './util/log.js';
import * as SURFACE from './agent/sdk/surface.js';
import { onRestore, restoreAll } from './gl/core.js';
import { chat } from './agent/chat-api.js';
import { mountTestApi } from './app/test-api.js';
/* ================================================================
   AURORA VEIL — entry point
   ------------------------------------------------------------
   Nothing else in the product is loaded by hand. This file exists
   for two reasons and no more: pull in the module graph, and
   publish the handle the end-to-end suite drives the app through.
   Every region of the product is reachable from AV, which is also
   how the agent's registry enumerates the screen.
   ================================================================ */
















/** @type {any} */ (window).AV = {
  TX,
  get AN(){ return AN; },
  get REC(){ return REC; },
  get INS(){ return INS; },
  FILT, DENS,
  go, answer, say, Spot, Halo, Veil, stage,
  ringGeom, ringAt,
  /* The extract writer, on the public surface so a test can prove that what
     survives a reload is what the vault sealed — without a button to press. */
  wireSave: save,
  wirePrefs: savePrefs,
  analyse, recurrences, redrawAll, openDrill,
  ready:Promise.resolve(),
  settings: SET,
  chat,
  /* The vault, on the same handle. Every part of the app is meant to be
     reachable from here, and "where did my transcript go" is exactly the
     question a test cannot answer by poking storage directly any more —
     the plaintext key it used to read is gone, by design. */
  vault: { erase: VAULT.erase, get: VAULT.get, names: VAULT.names, status: VAULT.vaultStatus },
  /* The chat panel's geometry and its attachments, on the same handle.
     A test drives the app the way the panel does, not the way its
     implementation happens to be arranged. Folding, the pill's caption
     and the rect are on it because all three are the panel's public
     behaviour, not its internals. */
  console: {
    geom: GEOM.G, fit: GEOM.fit, rect: GEOM.rect,
    toggleFloat: GEOM.toggleFloat, setMin: GEOM.setMin, busy: GEOM.busy
  },
  attach: ATTACH,
  sequence: SEQ,
  /* La puerta de primera instalación, en la superficie pública: una prueba
     tiene que poder preguntarle si está abierta y por qué, sin adivinar por
     el DOM. */
  splash: { boot: () => SPLASH.boot(), open: (reason) => SPLASH.open(reason), skip: () => SPLASH.skip(), state: splashState },
  /* El catálogo de superficie, en la superficie pública: una prueba tiene que
     poder preguntar qué regiones existen, dónde viven y qué las abre, sin
     recorrer el DOM por su cuenta. */
  surface: { catalogue: SURFACE.catalogue, find: SURFACE.find, elementOf: SURFACE.elementOf, reveal: SURFACE.reveal, gatesOf: SURFACE.gatesOf },
  sdk: SDK,
  log: LOG,
  registry: null
};

/* La superficie de prueba existe sólo con `av_test=1` en la URL. Se monta acá
   para que una prueba lea el libro y el informe de ingesta en el mismo lugar
   donde la aplicación los tiene. */
mountTestApi();

/* ------------------------------------------------------ boot log ---
   Everything below has already run by the time this file executes —
   the imports are hoisted and evaluated first — so "did the module
   graph load" is not observable here. What is observable is what
   booted and what the engine turned out to be. */
LOG.log('boot', 'module graph loaded · regions=' + document.querySelectorAll('[data-od-id]').length +
  ' · canvases=' + document.querySelectorAll('canvas').length);
LOG.logGL();

/* A lost context has to be rebuilt from the shaders, not merely
   awaited: the program objects belonged to the context that died. */
onRestore(function(){ restoreAll(); });

/* `init()` restores the extract, the transcript, the bank mappings and the
   extract history out of the vault before it decides what to draw, so it is
   asynchronous. A boot that throws used to leave a blank instrument with no
   explanation; this one says what went wrong and still shows something. */
/** @type {any} */ (window).AV.ready = init();
/** @type {any} */ (window).AV.ready.catch((e) => {
  LOG.log('boot', 'FALLO al arrancar: ' + ((e && e.message) || e));
  try { say('No pude levantar el arma: <b>' + ((e && e.message) || e) + '</b>. Recargá la ventana.'); } catch { /* nothing left to draw with */ }
});