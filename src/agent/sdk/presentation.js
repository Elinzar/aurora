import { mdToHtml } from '../prose.js';
import { P } from '../../app/prefs.js';
import { TX } from '../../data/state.js';
import { Spot } from '../../spot/spot.js';
import { elementOf } from './surface.js';
import { go } from '../../app/nav.js';
import { push } from '../places.js';
import { esc } from '../../dom/writer.js';
import { set_currency, set_range } from './screen.js';
let timer = 0, generation = 0;
export function cancelPresentation(){ generation++; clearTimeout(timer); timer = 0; Spot.stop(); document.querySelectorAll('.presentation--soft').forEach(element => element.classList.remove('presentation--soft','presentation--manual')); }
window.addEventListener('av:stop', cancelPresentation);
window.addEventListener('av:preferences', cancelPresentation);
window.addEventListener('keydown', event => { if(event.key === 'Escape' && document.hasFocus()) cancelPresentation(); });
function visible(id){
  const element = elementOf(id); if(!element) return false;
  const rect = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  return rect.width > 1 && rect.height > 1 && style.visibility !== 'hidden' && rect.bottom > 54 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth;
}
function action(message, label, run){
  const node = push('msg--a', 'Aurora', mdToHtml(message || 'Puedo mostrártelo en pantalla.'));
  const button = document.createElement('button'); button.type = 'button'; button.className = 'link link--acc'; button.textContent = label;
  button.addEventListener('click', run);
  const controls = document.createElement('div'); controls.className = 'msg__act'; controls.appendChild(button); node.querySelector('.msg__b').appendChild(controls);
}
export function present(args){
  const raw = args?.steps;
  if(!Array.isArray(raw) || !raw.length || raw.length > 12) return { ok:false, reason:'bad-steps', reason_es:'Necesito entre 1 y 12 pasos.' };
  const steps = [];
  for(const step of raw){
    if(!Array.isArray(step.ids) || !step.ids.length || step.ids.length > 20) return { ok:false, reason:'bad-targets', reason_es:'Cada paso necesita entre 1 y 20 objetivos reales.' };
    const ids = step.ids.filter(id => typeof id === 'string' && elementOf(id));
    if(!ids.length) return { ok:false, reason:'not-found', reason_es:'Ese objetivo no existe. Buscalo con inspect_ledger kind screen.' };
    const inferred = elementOf(ids[0])?.closest('.view')?.id.replace('view-','');
    if(step.view && !['pulso','orbita','registro'].includes(step.view)) return { ok:false, reason:'bad-view', reason_es:'Esa vista no existe.' };
    steps.push({ targets:ids, view:step.view || inferred, label:String(step.label || '').slice(0,100), note:mdToHtml(String(step.message || '').slice(0,600)) });
  }
  if(P.navigation === 'off') return { ok:true, presented:false, reason:'preference-off', note:'La persona prefiere sólo texto; explicá en el chat.' };
  const start = () => {
    if(P.navigation === 'off') return;
    cancelPresentation(); const token = generation;
    const usable = P.navigation === 'soft' ? steps.map(step => ({ ...step, targets:step.targets.filter(visible), view:undefined })).filter(step => step.targets.length) : steps;
    if(!usable.length) return;
    if(P.navigation === 'soft'){
      // Soft focus has no scroll, navigation, dimming or persistent overlay.
      let index = 0;
      const show = () => {
        if(token !== generation || P.navigation !== 'soft') return;
        document.querySelectorAll('.presentation--soft').forEach(element => element.classList.remove('presentation--soft','presentation--manual'));
        const step = usable[index];
        for(const id of step.targets) if(visible(id)){
          const element = elementOf(id); element.classList.add('presentation--soft');
          if(P.tourFinish === 'manual') element.classList.add('presentation--manual');
        }
        const message = push('msg--a', 'Aurora', step.note || esc(step.label));
        if(P.tourFinish === 'manual'){
          const button = document.createElement('button'); button.type = 'button'; button.className = 'link link--acc';
          button.textContent = index < usable.length - 1 ? 'Siguiente ›' : 'Terminar recorrido';
          button.addEventListener('click', () => { if(token !== generation) return; button.disabled = true; if(++index < usable.length) show(); else cancelPresentation(); });
          message.querySelector('.msg__b').appendChild(button);
        } else timer = window.setTimeout(() => { if(++index < usable.length) show(); else cancelPresentation(); }, P.tourPace);
      }; show(); return;
    }
    if(usable[0].view && usable[0].view !== TX.view) go(usable[0].view, { from:'agent' });
    Spot.start({ steps:usable, bar:usable.length > 1 ? usable.length + ' pasos' : usable[0].label });
    if(P.tourFinish === 'manual') return;
    const next = () => {
      if(token !== generation || !Spot.live) return;
      if(Spot.index >= Spot.steps.length - 1){ cancelPresentation(); return; }
      Spot.next(); timer = window.setTimeout(next, P.tourPace);
    };
    timer = window.setTimeout(next, P.tourPace);
  };
  if(P.navigation === 'button' || (steps.length > 1 && P.tourStart === 'button')){
    action(raw[0].message, steps.length > 1 ? 'Iniciar recorrido ›' : 'Mostrar en pantalla ›', start);
    return { ok:true, queued:true, steps:steps.length, mode:'button' };
  }
  if(P.navigation === 'soft' && !steps.some(step => step.targets.some(visible))) return { ok:true, presented:false, reason:'not-visible', note:'No moví ni desplacé la pantalla.' };
  start(); return { ok:true, presented:true, steps:steps.length, mode:P.navigation };
}
export function configureView(args){
  if(args.view && !['pulso','orbita','registro'].includes(args.view)) return { ok:false, reason:'bad-view' };
  if(args.days && !['7','30','90','5m','1y','3y','all'].includes(args.days)) return { ok:false, reason:'bad-range' };
  if(Boolean(args.start_date)!==Boolean(args.end_date)) return {ok:false,reason:'incomplete-range',reason_es:'Indicá fecha inicial y fecha final.'};
  if(args.currency && !TX.currencies.includes(args.currency)){
    /* La negativa sale de `set_currency`, que es quien la explica: devolver un
       `{ok:false}` pelado deja al modelo sin la razón, y sin la razón inventa
       un tipo de cambio para justificar por qué no se puede. */
    return set_currency({ currency:args.currency });
  }
  if(P.navigation === 'off' || P.navigation === 'soft') return { ok:true, changed:false, reason:'preference', note:'La persona no permite cambios automáticos de la lectura.' };
  const apply = () => {
    if(P.navigation === 'off' || P.navigation === 'soft') return {ok:true,changed:false,reason:'preference'};
    cancelPresentation();
    if(args.days||args.start_date){
      const result=set_range({ days:args.days, start_date:args.start_date, end_date:args.end_date });
      if(!result.ok) return result;
    }
    if(args.currency){
      /* El resultado se propaga. Sin esto, el modelo pedía una moneda que el
         archivo no tiene, la app no cambiaba nada, y el agente contestaba
         "listo" — la peor clase de mentira: la que el usuario no puede ver. */
      const changed = set_currency({ currency:args.currency });
      if(!changed.ok) return changed;
    }
    if(args.view) go(args.view, { from:'agent' });
    return {ok:true,changed:true};
  };
  if(P.navigation === 'button'){ action(args.message, 'Cambiar lectura ›', apply); return { ok:true, queued:true }; }
  return apply();
}
