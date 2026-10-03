import { answer } from './agent/answer.js';
import * as SDK from './agent/sdk/index.js';
import { say } from './agent/places.js';
import { go } from './app/nav.js';
import { DENS } from './charts/density.js';
import { redrawAll } from './app/redraw.js';
import { SET } from './app/settings.js';
import { init } from './app/wire.js';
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
import { onRestore, restoreAll } from './gl/core.js';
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
  analyse, recurrences, redrawAll, openDrill,
  settings: SET,
  sdk: SDK,
  log: LOG,
  registry: null
};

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

init();