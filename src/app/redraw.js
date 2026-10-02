import { drawDens } from '../charts/density.js';
import { drawFlow } from '../charts/flow.js';
import { drawPareto, drawRings } from '../charts/rings.js';
import { drawTrend } from '../charts/trend.js';
import { TX } from '../data/state.js';
import { AN } from '../views/pulso.js';
/* APP/REDRAW */







function redrawAll(){
  if(!TX.loaded) return;
  if(TX.view === 'pulso'){ drawFlow(AN); drawRings(AN); drawPareto(AN); }
  else if(TX.view === 'orbita') drawTrend();
  else if(TX.view === 'registro') drawDens();
}
export { redrawAll };
