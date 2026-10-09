import { say } from '../agent/places.js';
import { renderIntake } from '../app/intake.js';
import { choreograph, countTo } from '../charts/anim.js';
import { drawFlow } from '../charts/flow.js';
import { drawPareto, drawRings, renderRingFacts } from '../charts/rings.js';
import { analyse, recurrences, slice } from '../data/analytics.js';
import { concentration, fixedCosts, flow, verdict } from '../data/facts.js';
import { TX } from '../data/state.js';
import { esc, set } from '../dom/writer.js';
import { CAPU, CURNAME, DF_S, money, moneyC, n0, n1, perLong, perShort, sum } from '../format.js';
import { $ } from '../util/dom.js';
/* VIEWS/PULSO */














/* ================================================================
   12 · PULSO
   ================================================================ */
let AN = null, REC = null;
/* AN y REC son estado de ESTA vista, no de quien los lee. El agente y Órbita
   necesitan actualizarlos, y en el archivo único eso era trivial porque eran
   globales de script; entre módulos, escribir el nombre de otro módulo no es
   una operación. Por eso las dos actualizaciones pasan por acá: el dueño del
   estado decide cómo cambia, y todos los demás leen el binding en vivo. */
function setAnalysis(an){ AN = an; return AN; }
function setRecurrences(rec){ REC = rec; return REC; }
/* Cuántos cargos recurrentes se dibujan. El resolutor del agente tiene que
   respetar el mismo tope: un `rec-24` que la lista nunca pintó es un objetivo
   inexistente, y señalarlo no falla — cae al recorrido completo y termina
   encircling otra cosa. */
const REC_TOP = 18;
function renderPulso(){
  AN = analyse(TX.days, TX.cur, TX.range);
  REC = recurrences();
  const an = AN, cur = an.cur;
  $('#pulso-cur-label').textContent = CURNAME[cur] || cur;
  $('#pulso-days-label').textContent = TX.rangePreset === 'custom' ? 'rango elegido' : TX.rangePreset === 'all' ? 'todo el historial' : perLong(an.days);
  $('#pulso-period-label').textContent = an.last >= an.first ? DF_S.format(an.first) + ' → ' + DF_S.format(an.last) : '';
  $('#pulso-netcur').textContent = cur;
  $('#pulso-in').textContent  = moneyC(an.income, cur);
  $('#pulso-out').textContent = moneyC(an.spend, cur);
  $('#pulso-burn').textContent = money(an.burn, cur);
  $('#pulso-movs').textContent = n0(an.n);
  const net = $('#pulso-net'), stt = $('#pulso-state');
  const per  = TX.range ? (TX.rangePreset === 'all' ? 'el historial completo' : 'el rango elegido') : perShort(an.days);
  const perL = TX.range ? (TX.rangePreset === 'all' ? 'el historial completo' : 'el rango elegido') : perLong(an.days);
  const cierra = an.days === 7 ? 'cerrás' : 'cierra';
  if(an.income === 0 && an.spend === 0){ net.dataset.v = '0'; net.textContent = '—'; }
  else countTo(net, an.net, cur);
  if(an.income === 0){
    stt.dataset.tone = 'flat';
    stt.textContent = 'Tu extracto no registra entradas en ' + (CURNAME[cur] || cur) + ' en este período.';
  } else if(an.net < 0){
    stt.dataset.tone = 'neg';
    stt.textContent = CAPU(per) + ' ' + cierra + ' en rojo.';
  } else {
    stt.dataset.tone = 'pos';
    stt.textContent = CAPU(per) + ' ' + cierra + ' en verde.';
  }
  renderLever(an);
  if(an.income === 0){
    set($('#answer-say'), 'No veo <b>entradas</b> en ' + (CURNAME[cur] || cur) + ' en este período, así que no puedo decirte cómo cerrás: sólo que gastaste <b>' + money(an.burn, cur) + '</b> por día.');
  } else if(an.net < 0){
    set($('#answer-say'), 'Si el resto de ' + perL + ' fuera igual, entrá <b>' + moneyC(an.income, cur) + '</b> y salís con <b>' + moneyC(an.spend, cur) + '</b>. Te faltan <b>' + moneyC(-an.net, cur) + '</b> y el problema no es de un movimiento suelto: son <b>' + money(an.burn, cur) + '</b> por día contra un equilibrio de ' + money(an.eq, cur) + '.');
  } else {
    set($('#answer-say'), 'Entrá <b>' + moneyC(an.income, cur) + '</b> y salís con <b>' + moneyC(an.spend, cur) + '</b>: te sobran <b>' + moneyC(an.net, cur) + '</b>. El margen diario es de <b>' + money(an.eq - an.burn, cur) + '</b>, así que el margen real depende de que ' + per + ' no se corte a mitad de camino.');
  }
  renderIntake();
  const maxV = Math.max(1, ...an.cats.map(c => c.v));
  set($('#pulso-drivers'), an.cats.slice(0, 7).map((c, i) => {
    const times = an.rows.filter(r => r.amt < 0 && r.cat === c.cat).length;
    return '<button class="drv" type="button" data-drill="' + esc(c.cat) + '" data-od-id="driver-' + i + '" id="driver-' + i + '">' +
      '<div class="drv__top"><span class="drv__rank">' + String(i + 1).padStart(2, '0') + '</span>' +
      '<span class="drv__name">' + esc(c.cat) + '</span>' +
      '<span class="drv__amt">' + moneyC(c.v, cur) + '</span>' +
      '<span class="drv__pct">' + n1(c.share * 100) + '%</span></div>' +
      '<div class="drv__meter"><i style="width:' + (c.v / maxV * 100).toFixed(1) + '%"></i></div>' +
      '<div class="drv__sub">' + times + ' movimiento' + (times === 1 ? '' : 's') + '</div></button>';
  }).join('') || '<div class="empty">Sin salidas en esta moneda durante el período.</div>');
  choreograph($('#view-pulso'), [
    { at:   0, ms: 640, draw: e => drawFlow(an, e) },
    { at: 130, ms: 560, draw: e => drawRings(an, e) },
    { at: 260, ms: 470, draw: e => drawPareto(an, e) }
  ]);
  renderRingFacts(an);
  renderInsights(an);
  const other = TX.currencies.filter(c => c !== cur);
  set($('#pulso-note'), TX.currencies.length > 1
    ? '<b style="color:var(--fg);font-weight:500">Dos monedas, dos lecturas.</b> Tu extracto trae ' +
      TX.currencies.map(c => c + ' (' + n0(slice(an.days).filter(t => t.cur === c).length) + ' movimientos)').join(' y ') +
      '. No las sumo: el archivo no trae tipo de cambio y cualquiera que yo invente sería mentira' +
      (other.length ? '. Cambiá de moneda arriba para ver la otra.' : '.') +
      ' Cuando quieras comparar, pasame la cotización del día y lo hago explícito.'
    : 'Leí ' + n0(an.n) + ' movimientos en esta moneda. La línea del gráfico es tu media móvil de 7 días de salidas: si cae por debajo de la barra, es un día atípicamente barato — no una tendencia todavía.');
}
function renderLever(an){
  const cur = an.cur, say = $('#lever-say'), rng = $('#lever-range');
  /* El tope tiene que llegar hasta donde llega la decisión, y la decisión
     tiene dos lados.

       · Si gastás por encima de tu equilibrio, la decisión es "bajá $excess
         por día" y el tope es algo más que eso, para poder pasarte y cerrar
         en verde.
       · Si estás por debajo —que es el caso sano y el del extracto de
         demostración— la decisión no es "bajá": es "cuánto de tu margen te
         gastás". Bajar un peso por día cuando sobran trescientos no es una
         palanca, es un adorno.

     El mismo control, los dos lados, y el centro es "no cambiar nada".

     El bug: el tope se calculaba con el signo de `excess` hacia arriba, así
     que con `excess` negativo —es decir, siempre que estás bien— daba
     Math.max(1, negativo) = 1. La palanca quedaba muerta en las cuatro
     ventanas, no en dos: `max="1"` no se mueve. */
  const cap = Math.max(2, Math.round(Math.abs(an.excess) * 1.8));
  /* Un paso que no divide el tope deja el 0 —la posición "no cambio nada"—
     inalcanzable, y con ella el centro sin detente. */
  const step = Math.max(1, Math.round(cap / 400));
  const top = Math.ceil(cap / step) * step;
  rng.min = String(-top); rng.max = String(top); rng.step = String(step);
  rng.value = '0';
  const n = an.span || an.days;
  if(an.income === 0){
    set(say, 'Sin ingresos de <b>' + esc(cur) + '</b> en el período no hay punto de equilibrio que calcular. Mirá <b>sólo las salidas</b>: ' +
      '<span class="lever__num">' + money(an.burn, cur) + '</span> por día. Sin ingresos no hay equilibrio, y sin equilibrio no hay palanca.');
  } else if(an.excess > 0){
    set(say, 'Tu equilibrio diario es <span class="lever__num">' + money(an.eq, cur) + '</span>. Estás <b>' +
      money(an.excess, cur) + '</b> por día por encima: a la derecha de la palanca, bajá y el período de ' + n + ' días cierra en verde.');
  } else {
    set(say, 'Hoy estás <b>' + money(-an.excess, cur) + '</b> por día <i>por debajo</i> de tu equilibrio de <span class="lever__num">' +
      money(an.eq, cur) + '</span>. A la izquierda, gastá de ese margen; a la derecha, cerrá el período en ' + n + ' días.');
  }
  leverSync();
}
/** How far the period moves per unit of daily change. One formula, both
 *  directions: cutting spending by `cut` adds `cut` per day to the result;
 *  spending `cut` more subtracts it. The sign does the work, so there is no
 *  second code path that can disagree with the first. */
function leverSync(){
  const an = AN; if(!an) return;
  const rng = $('#lever-range');
  const cut = +rng.value;               /* >0 bajás · <0 gastás más */
  const n = an.span || an.days;
  const proj = an.net + cut * n;
  const dir = cut > 0 ? 'bajás ' : cut < 0 ? 'gastás ' : '';
  set($('#lever-dir'), cut === 0 ? 'La palanca · sin cambios todavía'
    : cut > 0 ? 'La palanca · ' + dir + money(cut, an.cur) + ' por día'
    : 'La palanca · ' + dir + money(-cut, an.cur) + ' por día más');
  set($('#lever-amt'), (cut > 0 ? '−' : cut < 0 ? '+' : '') + money(Math.abs(cut), an.cur) + ' / día');
  rng.setAttribute('aria-valuetext', (cut === 0 ? 'sin cambios'
    : (cut > 0 ? 'bajás ' : 'gastás ') + money(Math.abs(cut), an.cur) + ' por día')
    + '; el período proyecta ' + money(proj, an.cur));
  const el = $('#lever-proj');
  el.textContent = money(proj, an.cur);
  el.style.color = proj >= 0 ? 'var(--pos)' : 'var(--neg)';
}
function renderInsights(an){
  const rows = [];
  /* Read from the same facts the agent reads. The claim under the chart and
     the agent's answer to "why" are one computation, two renderings. */
  const fc = fixedCosts(an.cur);
  const cc = concentration(an);
  const top = cc.top;
  if(top){
    const inCat = an.rows.filter(r => r.amt < 0 && r.cat === top.cat);
    const times = inCat.length;
    const biggest = inCat.slice().sort((a, b) => a.amt - b.amt)[0];
    rows.push({
      claim: '<b>' + esc(top.cat) + '</b> se lleva el <b>' + n1(top.share * 100) + '%</b> de lo que gastás: ' + money(top.amount, an.cur) + ' en ' + an.days + ' días.',
      cause: times + ' movimientos · el más caro fue «' + esc(biggest.desc) + '», ' + DF_S.format(biggest.date) + ', ' + money(-biggest.amt, an.cur) + '.',
      label: 'Reparto del gasto', group: true, stepper: true,
      targets: an.cats.slice(0, 7).map((_, i) => 'driver-' + i)
    });
  }
  if(fc.count){
    rows.push({
      claim: 'Tu carga fija mensual es <b>' + money(fc.monthly, an.cur) + '</b> en <b>' + fc.count + '</b> cargos. No baja solo.',
      cause: esc(fc.items.slice(0, 3).map(r => r.desc.split(' ').slice(0, 2).join(' ')).join(' · ')) + (fc.count > 3 ? ' y ' + (fc.count - 3) + ' más' : '') + '.',
      label: 'Cargos recurrentes', view: 'orbita',
      targets: ['orbita-list', 'orbita-fixed']
    });
  }
  const h = Math.floor(an.byDay.length / 2);
  if(h > 2){
    const a = sum(an.byDay.slice(0, h).map(d => d.out)), b = sum(an.byDay.slice(h).map(d => d.out));
    if(a > 0){
      const d = (b - a) / a;
      rows.push({
        claim: d >= 0
          ? 'En la segunda mitad gastaste <b>' + n1(d * 100) + '% más</b> que en la primera: ' + money(b, an.cur) + ' contra ' + money(a, an.cur) + '.'
          : 'En la segunda mitad gastaste <b>' + n1(-d * 100) + '% menos</b> que en la primera: ' + money(b, an.cur) + ' contra ' + money(a, an.cur) + '.',
        cause: 'Promedio diario ' + money(a / h, an.cur) + ' → ' + money(b / (an.byDay.length - h), an.cur) + '. El ritmo cambió, no el nivel.',
        label: 'Flujo diario', targets: ['pulso-stage']
      });
    }
  }
  if(TX.currencies.length > 1){
    rows.push({
      claim: 'El extracto trae <b>dos monedas</b> y no las sumo. Tu CSV no trae cotización.',
      cause: 'Inventar un tipo de cambio haría que cada número de esta pantalla dejara de ser real.',
      label: 'Moneda', targets: ['seg-cur'], view: null
    });
  }
  set($('#ins-list'), rows.map((r, i) =>
    '<div class="ins__row" id="ins-' + i + '" data-od-id="insight-' + i + '">' +
      '<span class="ins__n">' + String(i + 1).padStart(2, '0') + '</span>' +
      '<div><p class="ins__claim">' + r.claim + '</p><p class="ins__cause">' + r.cause + '</p></div>' +
      '<div class="ins__act"><button class="link link--acc" type="button" data-ins="' + i + '">Señalar ›</button></div></div>'
  ).join(''));
  INS = rows;
}
let INS = [];
export { AN, INS, REC, REC_TOP, leverSync, renderInsights, renderLever, renderPulso, setAnalysis, setRecurrences };
