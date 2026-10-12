import { open as openSettings, set_ as setPref } from '../app/settings.js';
import { N, PLACES, logEl, say } from './places.js';
import { markShown } from './guide-block.js';
import { POINTER_VERB, resolvePointing, tourTokens } from './resolve.js';
import { TOURS, findTour, runTour, tourById } from './tours.js';
import { openIntake, syncPeriod, toast } from '../app/intake.js';
import { go } from '../app/nav.js';

import { grow } from '../app/wire.js';
import { analyse, recurrences } from '../data/analytics.js';
import { TX } from '../data/state.js';
import { esc } from '../dom/writer.js';
import { DF_L, DF_S, money, moneyC, n0, n1, norm, perShort, plusDays, sum } from '../format.js';
import { Spot } from '../spot/spot.js';
import { $ } from '../util/dom.js';
import { setAnalysis, setRecurrences } from '../views/pulso.js';
import { drillTo } from '../views/registro.js';
/* AGENT/ANSWER */

function paretoNote(an){
  if(!an || !an.cats.length) return 'Cargá un extracto y te muestro la concentración.';
  const c = an.cats, acc = [];
  let s = 0;
  for(let i = 0; i < c.length; i++){ s += c[i].share; acc.push(i + 1); if(s >= 0.8) break; }
  const rest = c.slice(acc.length).reduce((a, x) => a + x.share, 0);
  return acc.length === 1
    ? 'Una sola categoría se lleva el <b>80%</b> de tu gasto: <b>' + esc(c[0].cat) + '</b>.'
    : '<b>' + acc.length + ' categorías</b> explican el 80% de lo que gastaste. Las otras ' + (c.length - acc.length) +
      ' suman <b>' + n1(rest * 100) + '%</b>.';
}

/* ---------------------------------------------------------------
   17.4 · conversation
   --------------------------------------------------------------- */
const PREV = (an) => {
  /* El período anterior tiene el largo REAL del actual (`span`), no el número
     que lo pidió. Con "5 M" son 125 días antes del 1º de junio; con `days-1`
     el agente comparaba contra una ventana más ancha que la del gráfico de
     arriba, y los dos números no podían coincidir. */
  const span = an.span || an.days;
  const a = plusDays(an.first, -1);
  const from = new Date(a); from.setDate(from.getDate() - (span - 1));
  const rows = TX.txns.filter(t => t.cur === an.cur && t.date > from && t.date <= a);
  return { spend: -sum(rows.filter(t => t.amt < 0).map(t => t.amt)), income: sum(rows.filter(t => t.amt > 0).map(t => t.amt)) };
};
const tourHint = '<br>También podés escribir <em>"recorremé la app"</em>, <em>"señalamé la palanca"</em> o <em>"¿en qué gasté más?"</em>.';

/* Cuando alguien no encuentra algo, lo dice de muchas maneras y casi nunca
   con un verbo de señalamiento. Antes sólo entraban las preguntas con
   «dónde … está/queda», así que "¿dónde cargo el extracto?" —la pregunta más
   natural de todas— caía en las ramas conversacionales y el agente contestaba
   con un párrafo en vez de encuadrar el lugar. El agente no duda: si la
   persona busca algo, ofrece la guía. */
const WHERE_Q = /^(donde|dnde|adonde|a donde)\b(?!\s*(se me va|se va|va la plata))|no (lo |la |te )?(encuentro|veo|hay|se donde|s[eé] donde)|no s[eé] d[oó]nde|estoy perdid|me perd[ií]|no me doy cuenta|no me aparece/;

function answer(q){
  const n = norm(q);
  if(!TX.loaded){
    say('Necesito un extracto antes de poder responderte. Arrastrá el archivo que baja tu banco: puede ser CSV, Excel, PDF o una imagen. También podés probar con el de demostración — está generado con una semilla fija y te lo dejo marcado como ficticio.',
      { targets:['umbral-drop'], label:'Dónde cargar el archivo', view:null, intake:true, ask:'Cargar el de demostración' });
    Spot.start({ targets:['umbral-drop'], alt:['btn-replace','umbral-readout','intake'],
      label:'Dónde cargar el archivo', view:null, intake:true });
    return;
  }
  const an = setAnalysis(analyse(TX.days, TX.cur)), cur = an.cur, per = perShort(an.days);

  /* 1 · the pointer itself — the one thing the product exists for */
  if(POINTER_VERB.test(n) || tourTokens(n) || WHERE_Q.test(n)){
    if(tourTokens(n)){
      const t = findTour(q) || tourById('que-es-esto');
      if(runTour(t)) return;
    }
    const p = resolvePointing(n);
    if(p){
      say('<b>' + esc(p.label) + '</b> — ' + (p.places ? 'acá está.' : 'lo encontré en tus movimientos.'), p);
      if(Spot.start({ targets: p.targets, alt: p.alt, label: p.label, note: p.note, view: p.view, intake: p.intake })) return;
    }
    const t = findTour(q) || tourById('que-es-esto');
    say('No encontré un elemento con ese nombre. Te hago el recorrido completo, que es más útil.', { steps: t.steps(), tourId: t.id, view: 'pulso' });
    if(Spot.start({ steps: t.steps(), tourId: t.id })) return;
  }

  /* 2 · conversational openers */
  if(/^(hola|buenas|buen dia|hey|holis|que tal|ola|hey que)\b/.test(n)){
    say('Estoy. Tengo <b>' + n0(TX.txns.length) + '</b> movimientos de ' + TX.currencies.length + ' moneda' + (TX.currencies.length === 1 ? '' : 's') +
      '. En ' + per + ' estás ' + (an.net < 0 ? '<em>en rojo por ' + money(-an.net, cur) + '</em>' : '<em>en verde por ' + money(an.net, cur) + '</em>') + '.' + tourHint,
      { targets:['answer-head'], label:'El veredicto', note: N(PLACES[0]), ask:'¿En qué gasté más?' });
    Spot.start({ targets:['answer-head'], label:'El veredicto', note: N(PLACES[0]) });
    return;
  }
  if(/^(ayuda|que podes hacer|que sabes|como funciona|help|ayudame)\b/.test(n)){
    say('Sé hacer cuatro cosas: <b>decime un número</b> ("¿cuánto gasté?"), <b>explicarme la pantalla</b> ("señalamé la palanca"), ' +
      '<b>recorrme la app</b> paso a paso, y <b>abrirte un detalle</b> ("¿en qué gasté más?" → clic).' + tourHint,
      { targets:['console'], label:'El agente' });
    return;
  }
  if(/(resumen|como voy|c[oó]mo voy|balance|como viene|c[oó]mo viene|c[oó]mo estoy|veredicto|cerramos|cerr[aá] |como viene el mes)/.test(n)){
    const place0 = placeById('veredicto');
    say(an.income === 0
      ? 'En ' + per + ' no tenés entradas registradas en ' + cur + '. Salidas: <b>' + money(an.spend, cur) + '</b>.'
      : (an.net < 0
        ? 'Cerrás ' + per + ' en rojo por <b>' + money(-an.net, cur) + '</b>. Entraron ' + moneyC(an.income, cur) + ', salieron ' + moneyC(an.spend, cur) + ': gastás <b>' + n1(an.spend / an.income) + '×</b> lo que entra.'
        : 'Cerrás ' + per + ' en verde por <b>' + money(an.net, cur) + '</b>. Entraron ' + moneyC(an.income, cur) + ' y saliste' + (an.spend > 1000 ? 'n' : '') + ' con ' + moneyC(an.spend, cur) + '.'),
      { targets:place0.targets, label:place0.label, note: N(place0) });
    Spot.start({ targets: place0.targets, alt: place0.alt, label: place0.label, note: N(place0) });
    return;
  }
  if(/(cuanto gaste|cu[aá]nto gast[eé]|gast[eé] en total|total gastado|cuanto sale|cuanto llevo|cuantollev[oó]|gasto total| cuanto gaste)/.test(n)){
    const p = PREV(an);
    const d = p.spend ? (an.spend - p.spend) / p.spend * 100 : 0;
    const pl = placeById('flujo');
    say('En ' + an.days + ' días gastaste <b>' + money(an.spend, cur) + '</b> — ' + money(an.burn, cur) + ' por día. ' +
      (p.spend ? 'El período anterior fueron ' + money(p.spend, cur) + ', o sea <b>' + (d >= 0 ? 'gastás ' + n1(d) + '% más' : 'gastás ' + n1(-d) + '% menos') + '</b>.' : 'No tengo un período anterior comparable.'),
      { targets:pl.targets, label:pl.label, note: N(pl), ask:'¿En qué lo gastaste?' });
    Spot.start({ targets: pl.targets, alt: pl.alt, label: pl.label, note: N(pl) });
    return;
  }
  if(/(en qu[eé] gast[eé]|donde se me va|d[oó]nde se me va|mayor gasto|peor categor|categorias|categor[ií]as|reparto|concentrac)/.test(n)){
    const top = an.cats.slice(0, 3);
    if(!top.length){ say('No tengo salidas en ' + cur + ' para este período.'); return; }
    const t = findTour('donde-se-va') || TOURS[1];
    const steps = t.steps();
    say('De ' + moneyC(an.spend, cur) + ' que salieron en ' + an.days + ' días:<br>' +
      top.map((c, i) => '<b>' + (i + 1) + '. ' + esc(c.cat) + '</b> — ' + moneyC(c.v, cur) + ' (' + n1(c.share * 100) + '%)').join('<br>') +
      '<br>Te las encuadro una por una.', { steps, tourId: t.id });
    if(!Spot.start({ steps })) say('No encontré las filas en esta vista.');
    return;
  }
  if(/(equilibrio|palanca|leva|cerrar en verde|ahorrar|reduci|reduz|corte|cortar|que hago)/.test(n)){
    const pl = placeById('palanca');
    say(an.income === 0
      ? 'Sin ingresos de ' + cur + ' no hay equilibrio que calcular en este período.'
      : (an.excess > 0
        ? 'Tu equilibrio diario es <b>' + money(an.eq, cur) + '</b> y estás gastando ' + money(an.burn, cur) + '. Te sobran <em>' + money(an.excess, cur) + ' por día</em> para cerrar ' + per + ' en verde.'
        : 'Estás <b>' + money(-an.excess, cur) + '</b> por día por debajo de tu equilibrio de ' + money(an.eq, cur) + '. Hay margen.'),
      { targets:pl.targets, label:pl.label, note: N(pl) });
    if(!Spot.start({ targets:pl.targets, alt:pl.alt, label:pl.label, note: N(pl) })) say('No encontré la palanca en esta vista.');
    return;
  }
  if(/(suscrip|recurrente|mensualidad|cargos?|netflix|spotify|adobe|notion|icloud|fijo|servicios)/.test(n)){
    const rec = setRecurrences(recurrences()).filter(r => r.cur === cur);
    const t = findTour('fijos') || TOURS[2];
    if(!rec.length){
      const pl = placeById('orbitlist');
      say('No detecté cargos mensuales repetidos en ' + cur + '. Te dejo la pantalla por si querés mirarla igual.',
        { targets:pl.targets, label:pl.label, note: N(pl), view:'orbita' });
      go('orbita');
      Spot.start({ targets:pl.targets, alt:pl.alt, label:pl.label, view:'orbita' });
      return;
    }
    const fixed = sum(rec.map(r => r.monthly));
    const steps = t.steps();
    say('Detecté <b>' + rec.length + '</b> cargos mensuales por <b>' + money(fixed, cur) + '</b>. Los tres más pesados:<br>' +
      rec.slice(0, 3).map(r => '<b>' + esc(r.desc.split(' ').slice(0, 2).join(' ')) + '</b> — ' + money(r.monthly, cur) + '/mes, próximo ' + DF_S.format(r.next)).join('<br>') +
      '<br>Te los señalo uno por uno en Órbita.', { steps, tourId: t.id });
    if(!Spot.start({ steps })) say('No encontré la lista de cargos.');
    return;
  }
  if(/(sueldo|ingreso|entrada|cobro|gan[eé]|salario|entr[oó]|cuanto entra)/.test(n)){
    const inc = an.rows.filter(t => t.amt > 0).sort((a, b) => b.amt - a.amt);
    const pl = placeById('flujo');
    say(inc.length
      ? 'Entraron <b>' + money(an.income, cur) + '</b> en ' + an.days + ' días, en ' + inc.length + ' movimiento' + (inc.length === 1 ? '' : 's') + '. El más grande: <b>' + esc(inc[0].desc) + '</b>, ' + money(inc[0].amt, cur) + ' el ' + DF_S.format(inc[0].date) + '. Te señalo la banda de arriba del gráfico.'
      : 'No tenés ingresos registrados en ' + cur + ' en este período.',
      { targets:pl.targets, label:pl.label, note: N(pl) });
    if(!Spot.start({ targets:pl.targets, alt:pl.alt, label:pl.label, note: N(pl) })) say('No encontré el gráfico en esta vista.');
    return;
  }
  if(/(ritmo|tendencia|media|flujo|ayer|esta semana|ultimos dias|d[ií]as?)/.test(n)){
    const h = Math.floor(an.byDay.length / 2);
    const a = sum(an.byDay.slice(0, h).map(d => d.out)), b = sum(an.byDay.slice(h).map(d => d.out));
    const d = a ? (b - a) / a * 100 : 0;
    const pl = placeById('flujo');
    say('Tu ritmo diario es <b>' + money(an.burn, cur) + '</b>. En la segunda mitad del período gastaste <b>' + money(b, cur) + '</b> contra ' + money(a, cur) + ' en la primera: ' +
      (Math.abs(d) < 4 ? 'el ritmo <em>no se movió</em>.' : d > 0 ? '<em>subió ' + n1(d) + '%</em>.' : '<em>bajó ' + n1(-d) + '%</em>.'),
      { targets:pl.targets, label:pl.label, note: N(pl) });
    if(!Spot.start({ targets:pl.targets, alt: pl.alt, label: pl.label, note: N(pl) })) say('No encontré el gráfico en esta vista.');
    return;
  }
  if(/(registro|movimientos|buscar|filtrar|densidad|histograma|lista|transacci)/.test(n)){
    const pl = placeById('tabla'), pd = placeById('densidad');
    say('Tenés <b>' + n0(TX.txns.length) + '</b> movimientos cargados. La densidad de arriba te deja acotar un rango arrastrando; los filtros de abajo recortan por texto, categoría y cuenta.',
      { targets:pd.targets.concat(pl.targets, ['reg-filters']), label:'El registro', note: N(pd) });
    if(!Spot.start({ targets: pd.targets.concat(pl.targets, ['reg-filters']), alt: (pd.alt || []).concat(pl.alt || []), label:'El registro', note: N(pd), view:'registro' })) say('No encontré el registro.');
    return;
  }
  if(/(dolar|d[oó]lar|usd|peso|uyu|moneda|cotiz)/.test(n)){
    const pl = placeById('moneda');
    say(TX.currencies.length > 1
      ? 'Tu extracto trae <b>' + TX.currencies.join(' y ') + '</b>. No los sumo: el archivo no trae tipo de cambio, y cualquiera que yo invente haría falso cada número de esta pantalla. El selector de arriba cambia la lectura.'
      : 'Todo lo que cargaste está en <b>' + TX.currencies[0] + '</b>, así que no hay problema de sumar monedas.',
      { targets:pl.targets, label:pl.label, note: N(pl) });
    if(!Spot.start({ targets:pl.targets, alt:pl.alt, label:pl.label, note: N(pl) })) say('No encontré el selector de moneda.');
    return;
  }
  /* Ajustes — el agente no se limita a encirrar un control: lo acciona.
     Es la diferencia entre un mapa y un copiloto, y es la única parte del
     producto donde "señalar" alcanza para algo más que entender. */
  if(/(ajuste|configur|preferenc|personaliz|\btema\b|acento|\bjade\b|cobalto|densidad|compact|modo)/.test(n)){
    if(/(claro|luz|d[ií]a|papel|light)/.test(n)) return doPref('theme', 'light', 'Tema claro');
    if(/(oscuro|dark|night|noche)/.test(n)) return doPref('theme', 'dark', 'Tema oscuro');
    if(/\bauto\b/.test(n)) return doPref('theme', 'auto', 'Tema automático');
    if(/jade/.test(n)) return doPref('accent', 'jade', 'Acento jade');
    if(/cobalto/.test(n)) return doPref('accent', 'cobalt', 'Acento cobalto');
    if(/oro/.test(n)) return doPref('accent', 'gold', 'Acento oro');
    if(/compact/.test(n)) return doPref('density', 'compact', 'Densidad compacta');
    if(/c[oó]moda|holgada/.test(n)) return doPref('density', 'roomy', 'Densidad cómoda');
    const ps = placeById('ajustes');
    say('Los ajustes viven en la rueda de la barra lateral, y te los abro ahora. Puedo cambiar el tema, el acento y la densidad si me lo pedís con palabras.',
      { settings:true, targets:['btn-settings'], label:'Los ajustes', note: N(ps) });
    openSettings();
    return;
  }

  /* Los meses sueltos se aceptan igual que los días: quien tiene el extracto
     en la mano piensa "en los últimos cinco meses", no "en 150 días". */
  if(/\b(cinco|5)\s*(mes|meses)\b|\b150\s*(d|dias|d[ií]as|days)\b/.test(n)){ if(n_period(150)) return; }
  else if(/(ultimos|ultimas|[uú]ltimo|[uú]ltima|pasados|pasadas)\s*(7|30|90|150)|(\b7\b|\b30\b|\b90\b|\b150\b)\s*(d|dias|d[ií]as|days)\b/.test(n)){
    if(n_period(n.match(/(7|30|90|150)/) ? +n.match(/(7|30|90|150)/)[1] : TX.days)) return;
  }

  function doPref(key, val, label){
    setPref(key, val);
    say('Listo: <b>' + esc(label) + '</b>. El campo, los gráficos y el halo se repintaron con los mismos valores: cambiar el estilo no cambia ni un número de la pantalla.',
      { settings:true, view: TX.view });
    return true;
  }

  function n_period(d){
    if([7, 30, 90, 150].indexOf(d) < 0) return false;
    /* No explicit save: `go()` persists the reading, and persisting it here
       too re-encrypted every movement for a change that touches none of them. */
    TX.days = d; syncPeriod(); go(TX.view, { silent: true });
    const an2 = analyse(d, TX.cur);
    const lbl = d === 150 ? '150 días · cinco meses' : d + ' días';
    say('Cambié la lectura a <b>' + lbl + '</b>. Resultado: ' + (an2.net < 0 ? 'en rojo por ' + money(-an2.net, cur) : 'en verde por ' + money(an2.net, cur)) + '. Te señalo el veredicto y el flujo.',
      { targets:['pulso-verdict','pulso-stage'], label:lbl, note: 'El período ahora es <b>' + lbl + '</b>: todas las cifras de la pantalla se recalcularon.' });
    Spot.start({ targets:['pulso-verdict','pulso-stage'], label:lbl,
      note: 'El período ahora es <b>' + lbl + '</b>: todas las cifras de la pantalla se recalcularon.' });
    return true;
  }

  /* 3 · a number in the question: look for the movement */
  const qn = q.replace(/[^\d.,]/g, '');
  if(qn.length > 2){
    const target = parseFloat(qn.replace(/\./g, '').replace(',', '.')) || parseFloat(qn.replace(/,/g, ''));
    if(!isNaN(target) && target > 0){
      const near = TX.txns.filter(t => t.cur === cur).map(t => ({ t: t, e: Math.abs(Math.abs(t.amt) - target) }))
        .filter(x => x.t.amt < 0).sort((a, b) => a.e - b.e)[0];
      if(near && near.e < Math.max(20, target * 0.02)){
        const t = near.t;
        say('El movimiento más cercano a <b>' + n0(target) + '</b> es <b>' + esc(t.desc) + '</b>, ' + money(-t.amt, cur) + ' el ' + DF_L.format(t.date) + ' — categoría ' + esc(t.cat) + '. Te abro el detalle.',
          { targets:['reg-drill'], label:'Detalle · ' + t.cat, view:'registro' });
        drillTo(t.cat);
        return;
      }
    }
  }
  say('No caigo en qué preguntaste. Puedo darte el veredicto de ' + per + ', el total gastado, el reparto por categoría, los cargos recurrentes, el ritmo diario, o mirar un importe concreto que me pases. También podés pedirme <em>"señalamé X"</em> y lo encuadro.' + tourHint,
    { targets:['answer-head'], label:'El veredicto', note: N(placeById('veredicto')), ask:'¿En qué gasté más?' });
  Spot.start({ targets:['answer-head'], label:'El veredicto', note: N(placeById('veredicto')) });
}
function placeById(id){ return PLACES.filter(p => p.id === id)[0] || { targets: ['answer-head'], label: 'El veredicto', note: '', _keys: '' }; }

logEl.addEventListener('click', e => {
  const b = e.target.closest('[data-spot],[data-go],[data-ask],[data-tour],[data-intake],[data-settings]');
  if(!b) return;
  const o = (b.closest('.msg') || {})._o || {};
  if(b.dataset.ask){ $('#ask-in').value = b.dataset.ask; grow($('#ask-in')); $('#ask-in').focus(); return; }
  if(b.dataset.go){ go(b.dataset.go); return; }
  if(b.dataset.intake){ openIntake(); return; }
  if(b.dataset.settings){ openSettings(); return; }
  if(b.dataset.tour){
    const t = tourById(b.dataset.tour) || tourById('que-es-esto');
    const steps = t.steps();
    if(Spot.start({ steps, tourId: t.id })){ markShown(b); return; }
  }
  if(b.dataset.spot){
    const started = (o.steps && o.steps.length)
      ? Spot.start({ steps: o.steps, tourId: o.tourId })
      : Spot.start({ targets: o.targets, alt: o.alt, label: o.label, note: o.note, view: o.view, intake: o.intake });
    /* El botón cambia a «Ver otra vez» recién cuando el halo se encendió: si
       no encontró el elemento, tiene que seguir ofreciendo. */
    if(started) markShown(b);
    else toast('No encontré ese elemento en pantalla.');
  }
});
export { PREV, answer, paretoNote, placeById, tourHint };
