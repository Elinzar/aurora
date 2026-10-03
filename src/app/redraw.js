import { drawDens } from '../charts/density.js';
import { drawFlow } from '../charts/flow.js';
import { drawPareto, drawRings } from '../charts/rings.js';
import { drawTrend } from '../charts/trend.js';
import { stage } from '../charts/anim.js';
import { TX } from '../data/state.js';
import { AN } from '../views/pulso.js';
import { log } from '../util/log.js';
/* APP/REDRAW */







function redrawAll(){
  if(!TX.loaded) return;
  if(TX.view === 'pulso'){ drawFlow(AN); drawRings(AN); drawPareto(AN); }
  else if(TX.view === 'orbita') drawTrend();
  else if(TX.view === 'registro') drawDens();
  /* A chart that silently drew nothing is indistinguishable from a chart
     that drew something off-screen. The instance counts are the difference. */
  const id = { pulso: '#stage-pulso', orbita: '#stage-trend', registro: '#stage-dens' }[TX.view];
  const s = id ? stage(id) : null;
  log('redraw', TX.view + ' · rows=' + (TX.txns ? TX.txns.length : 0) +
    ' · batcher=' + (s ? s.count() : 'none'));
}
export { redrawAll };
