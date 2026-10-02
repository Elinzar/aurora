import { paretoNote } from './answer.js';
import { say } from './places.js';
import { score } from './resolve.js';
import { open } from '../app/settings.js';
import { TX } from '../data/state.js';
import { DF_S, money, moneyC, n1, norm } from '../format.js';
import { Spot } from '../spot/spot.js';
import { AN, REC } from '../views/pulso.js';
/* AGENT/TOURS */











const TOURS = [
  { id:'que-es-esto', title:'Qué es esto',
    keys:'que es esto de que se trata tour orientame explicame',
    open: an => 'Te doy la vuelta completa en <b>' + (an ? an.days : 30) + ' pasos</b>. Cada paso te señala un lugar y te explica qué mirar. Usá ‹ › para avanzar, o Escape para salir.',
    steps: () => [
      { targets:['answer-head'], label:'El veredicto', view:'pulso', note: an => 'Un número, no un tablero: <b>' + money(an.net, an.cur) + '</b> en ' + an.days + ' días. Debajo, la frase dice con qué color terminás el período.' },
      { targets:['pulso-lever'], label:'La palanca', view:'pulso', note: an => 'Tu equilibrio es <b>' + money(an.eq, an.cur) + '</b> por día. ' + (an.excess > 0 ? 'Estás <b>' + money(an.excess, an.cur) + '</b> por encima: bajá la palanca y el período cierra en verde.' : 'Tenés <b>' + money(-an.excess, an.cur) + '</b> de margen por día.') },
      { targets:['pulso-stage'], label:'El flujo diario', view:'pulso', note: an => 'Arriba, tu saldo acumulado: sube cuando entra la plata y baja mientras gastás. Abajo, un día por columna — <b>en rojo los que superaron tu media diaria</b>. Gastaste ' + money(an.burn, an.cur) + ' por día en promedio.' },
      { targets:['pulso-rings'], label:'La concentración', view:'pulso', note: an => paretoNote(an) },
      { targets:['pulso-insights'], label:'Lo que cambió', view:'pulso', note: () => 'Cuatro afirmaciones con su causa. Cada una tiene un botón para que te la señale sin que tengas que buscarla.' },
      { targets:['orbita-list'], label:'Órbita', view:'orbita', note: () => 'Tu carga fija mensual: lo que se va solo. Bajá acá a ver cuánto es y cuándo vuelve cada cobro.' },
      { targets:['reg-tbl'], label:'El registro', view:'registro', note: () => 'Cada movimiento del extracto, con filtros y densidad para acotar. Es la fuente: todo lo de arriba sale de esta tabla.' }
    ] },
  { id:'donde-se-va', title:'Dónde se va la plata',
    keys:'donde se va la plata en que gastas categorias reparto',
    open: an => 'Vamos categoría por categoría, de la más pesada a la más liviana.',
    steps: () => (AN ? AN.cats.slice(0, 5).map((c, i) => ({
      targets:['driver-' + i], label: c.cat, view: TX.view,
      note: '<b>' + moneyC(c.v, AN.cur) + '</b> — ' + n1(c.share * 100) + '% de lo que gastaste en ' + AN.days + ' días.<br>' +
        (i === 0 ? 'Es la categoría más pesada del período.' : 'La número ' + (i + 1) + ' de ' + Math.min(5, AN.cats.length) + '.')
    })) : [{ targets:['pulso-drivers'], label:'En qué se va', view:'pulso', note: () => 'Cargá un extracto y te lo desgloso.' }]) },
  { id:'fijos', title:'Los cargos que se van solos',
    keys:'suscripciones cargos recurrentes fijos se van solo servicios',
    open: () => 'Te llevo a Órbita y te señalo lo que se descuenta solo.',
    steps: () => {
      const rec = (REC || []).filter(r => r.cur === TX.cur).slice(0, 5);
      /** @type {any[]} */
      const st = [{ targets:['orbita-fixed'], label:'La carga fija', view:'orbita',
        note: () => { const f = (REC || []).filter(r => r.cur === TX.cur); const t = f.reduce((a, r) => a + r.monthly, 0);
          return f.length ? 'Son <b>' + money(t, TX.cur) + '</b> por mes en ' + f.length + ' cargos. No baja solo salvo que vos lo bajes.' : 'No detecté cargos mensuales repetidos en ' + TX.cur + '.'; } }];
      rec.forEach((r, i) => st.push({ targets:['rec-' + i], label: r.desc.split(' ').slice(0, 2).join(' '), view:'orbita',
        note: '<b>' + money(r.monthly, r.cur) + '</b> por mes · próximo <b>' + DF_S.format(r.next) + '</b>' }));
      return st;
    } },
  { id:'cazar', title:'Cazar un movimiento',
    keys:'cazar buscar un movimiento donde lo vi un importe concreto',
    open: () => 'Te muestro el camino completo: densidad, filtros, y el detalle de la categoría.',
    steps: () => [
      { targets:['reg-density'], label:'La densidad', view:'registro', note: () => 'Los últimos 90 días. Arrastrá para acotar; la tabla se recorta sola.' },
      { targets:['reg-filters'], label:'Los filtros', view:'registro', note: () => 'Texto libre más categoría y cuenta. Se combinan.' },
      { targets:['reg-tbl'], label:'La tabla', view:'registro', note: () => 'Cada fila es un movimiento. Hacé clic en cualquiera y se abre el detalle de su categoría.' }
    ] },
  { id:'monedas', title:'Por qué no los sumo',
    keys:'monedas por que no los sumo dolar tipo de cambio monedas honestidad',
    open: () => 'La regla más importante de esta herramienta, en tres pasos.',
    steps: () => [
      { targets:['seg-cur'], label:'El selector', view:null, note: () => 'Podés leer el archivo en cualquiera de las monedas que trae. Lo que no podés es verlas sumadas.' },
      { targets:['pulso-note'], label:'La nota', view:'pulso', note: () => 'El CSV de un banco no trae tipo de cambio. Si yo inventara uno, cada número de esta pantalla dejaría de ser real.' }
    ] }
];
const tourById = id => TOURS.filter(t => t.id === id)[0] || null;
function findTour(q){
  const n = norm(q);
  let best = null, s = 0;
  TOURS.forEach(t => { const v = score(t.keys + ' ' + t.title, n.split(/\s+/)); if(v > s){ s = v; best = t; } });
  return s >= 12 ? best : null;
}
function runTour(t){
  const steps = t.steps().filter(st => (st.targets || []).some(id => document.getElementById(id)));
  if(!steps.length) return false;
  say(typeof t.open === 'function' ? t.open(AN) : t.open, { steps, tourId: t.id, view: steps[0].view });
  return Spot.start({ steps, tourId: t.id });
}
export { TOURS, findTour, runTour, tourById };
