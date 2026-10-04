import * as GEOM from '../../app/console.js';
import { log } from '../../util/log.js';
/* AGENT/SDK/SEQUENCE
 * ================================================================
 * The agent explaining itself in a sequence.
 * ------------------------------------------------------------
 * Some explanations are one sentence and some are a route: "esto es lo
 * que pasó, ahora mirá acá, y acá está lo que podés mover". Asking the
 * model to emit all of that in one bubble produces a wall of text and a
 * halo that appears on nothing in particular, because the answer and the
 * screen arrive at the same instant and the person cannot see which
 * sentence the ring belongs to.
 *
 * So the agent folds itself into the top bar and plays the explanation as
 * a chain of events: each step says its piece in the pill, runs one tool,
 * and holds long enough to be read. The panel is out of the way the whole
 * time, so the thing being pointed at is the only thing on screen. When
 * the last step finishes the panel comes back at the size and in the
 * format it had — unless the agent decided it should not.
 *
 * The runner returns immediately. A sequence is four tool calls' worth of
 * waiting, and the loop has a step budget: if the tool waited for it, the
 * model would spend its whole turn on one gesture and burn the rest on
 * the apology for being slow.
 *
 * Two things this will not do:
 *   · run twice at once — a second call cancels the first, because two
 *     chains of events narrating over each other is not an explanation;
 *   · unfold a panel the person folded themselves. If it was already in
 *     the bar when the sequence started, it stays there.
 * ================================================================ */

const MAX_STEPS = 12;
const HOLD_MIN = 400;
const HOLD_MAX = 4000;
/** Who owns the pill while a sequence narrates. */
const OWNER = 'sequence';

/** @type {{cancelled:boolean, cancel:() => void}|null} */
let current = null;

/** @param {number} ms */
const wait = (ms) => new Promise(res => setTimeout(res, Math.max(0, ms)));

/**
 * Hold a step for its time, but not past the moment it stops being true.
 *
 * The alternative is `await wait(hold_ms)` and a check between steps, which
 * means a person who pulls the panel back down mid-step waits out the rest
 * of a four-second hold while the narration keeps ticking in a pill that
 * is no longer on screen. Polling in slices costs one timer and stops the
 * chain within a tenth of a second of the decision.
 *
 * @param {number} ms
 * @param {() => boolean} until true when the step should stop
 */
async function hold(ms, until){
  const end = Date.now() + Math.max(0, ms);
  while(Date.now() < end){
    if(until()) return false;
    await wait(Math.min(100, end - Date.now()));
  }
  return !until();
}

/** @param {any} v @param {number} lo @param {number} hi @param {number} d */
const num = (v, lo, hi, d) => (typeof v === 'number' && isFinite(v) ? Math.min(Math.max(v, lo), hi) : d);

/**
 * Play a chain of steps.
 *
 * @param {any} args `{steps:[{say,tool,args,hold_ms}], reopen?:boolean}`
 * @param {(name:string, args:any) => Promise<any>} call runs one tool by name
 * @returns {Promise<any>}
 */
async function run(args, call){
  const raw = Array.isArray(args.steps) ? args.steps : [];
  if(!raw.length){
    return { ok:false, reason:'bad-value', reason_es:'La secuencia no tiene pasos. Cada paso dice qué muestra y, si quiere, qué herramienta corre.' };
  }
  const steps = raw.slice(0, MAX_STEPS).map((/** @type {any} */ s) => ({
    say: typeof s.say === 'string' ? s.say : '',
    tool: typeof s.tool === 'string' && s.tool ? s.tool : null,
    args: s.args && typeof s.args === 'object' ? s.args : {},
    hold_ms: num(s.hold_ms, HOLD_MIN, HOLD_MAX, 1600)
  }));
  /* A person folded this panel, so the sequence does not get to decide it
     comes back. Recording it is the whole difference between "the agent
     put itself away" and "the agent opened a drawer I had closed". */
  const wasFolded = GEOM.G.min;
  /* The flag lives on the token, not in a module variable: a shared one
     means a second sequence silently cancels the first one's loop body
     mid-`await`, which is a bug you only see twice a week. */
  const token = { cancelled: false, cancel(){ token.cancelled = true; } };
  if(current) current.cancel();
  current = token;

  /* Fold first, with the first step's words already in the pill, so the
     transition and the first thing said are one event and not two. The
     owner tag means the turn that asked for this sequence cannot wipe the
     caption from under it when the model stops talking. */
  GEOM.setMin(true, { label: steps[0].say || 'Agente', owner: OWNER });

  (async () => {
    let done = 0;
    for(const s of steps){
      if(token.cancelled) break;
      /* Unfolded by hand mid-sequence: the person wants it back. */
      if(!GEOM.G.min){ break; }
      GEOM.busy(s.say || 'Agente', OWNER);
      if(s.tool && typeof call === 'function'){
        try{
          const r = await call(s.tool, s.args);
          /* A tool that refused leaves a sentence, and the pill shows it
             rather than pretending the step worked. */
          if(r && r.ok === false) GEOM.busy(r.reason_es || r.reason || s.say, OWNER);
        }catch(e){
          GEOM.busy(s.tool + ': ' + ((e && e.message) || 'falló'), OWNER);
        }
      }
      done++;
      await hold(s.hold_ms, () => token.cancelled || !GEOM.G.min);
    }
    if(token.cancelled){
      /* Interrupted: restore the room to what it was, not to what the
         sequence wanted. */
      GEOM.busy('', OWNER);
      if(!wasFolded && !GEOM.G.min) GEOM.setMin(true);
      log('sequence', 'cancelada en el paso ' + done);
      return;
    }
    GEOM.busy('', OWNER);
    if(wasFolded || args.reopen === false){
      log('sequence', done + ' pasos, se queda en la barra');
    }else{
      GEOM.setMin(false);
      log('sequence', done + ' pasos, vuelve a ' + (GEOM.G.float ? 'flotante' : 'acoplado'));
    }
    current = null;
  })();

  return { ok:true, steps:steps.length, playing:true, was_folded:wasFolded };
}

/** Stop whatever is playing. The panel stays where the sequence left it. */
function cancel(){
  if(current){ current.cancel(); current = null; }
}

export { cancel, run };
