import { drawTrend } from '../charts/trend.js';
import { analyse, recurrences } from '../data/analytics.js';
import { fixedCosts } from '../data/facts.js';
import { TX } from '../data/state.js';
import { esc, set } from '../dom/writer.js';
import { CURNAME, DF_S, daySpan, median, money, n0, n1, sum } from '../format.js';
import { $ } from '../util/dom.js';
import { REC_TOP, setRecurrences } from './pulso.js';
/* VIEWS/ORBITA */










/* ================================================================
   13 · ÓRBITA
   ================================================================ */
function renderOrbita(){
  const recs = setRecurrences(recurrences());
  /* Every figure below is `fixedCosts` — the object the agent gets when it
     asks what the recurring charges are. One computation, two renderings. */
  const fx = fixedCosts(TX.cur);
  const rec = fx.items;
  const an = analyse(30, TX.cur);
  const fixed = fx.monthly;
  $('#orbita-cur-label').textContent = CURNAME[TX.cur] || TX.cur;
  $('#orbita-fixedcur').textContent = TX.cur;
  $('#orbita-fixed').textContent = fx.count ? money(fixed, TX.cur) : '—';
  $('#orbita-count').textContent = n0(fx.count) + (fx.count > REC_TOP ? ' (' + REC_TOP + ' en la lista)' : '');
  $('#orbita-share').textContent = an.spend ? n1(fx.shareOfSpend * 100) + '%' : '—';
  $('#orbita-median').textContent = fx.count ? money(fx.median, TX.cur) : '—';
  $('#orbita-new').textContent = n0(fx.newCount);
  $('#orbita-sum').textContent = 'detectados en 180 días de movimientos';
  const share = fx.shareOfSpend;
  const stt = $('#orbita-state');
  if(!rec.length){ stt.dataset.tone = 'flat'; stt.textContent = 'No detecté cargos mensuales repetidos en esta moneda.'; }
  else if(share > 0.5){ stt.dataset.tone = 'neg'; stt.textContent = 'Más de la mitad de tu gasto se decidió solo este mes.'; }
  else if(share > 0.32){ stt.dataset.tone = 'flat'; stt.textContent = 'Una tercera parte de tu gasto ya está comprometida.'; }
  else { stt.dataset.tone = 'pos'; stt.textContent = 'Tu carga fija es manejable: lo demás lo controlás vos.'; }
  const medM = fx.median;
  const list = rec.slice(0, REC_TOP);
  /* Un tope silencioso es una mentira: si tu extracto tiene 24 cargos y se
     muestran 18, la línea dice cuál es el total y cuántos no entran. */
  const rest = rec.length - list.length;
  set($('#orbita-list'), list.map((r, i) => {
    const tag = daySpan(r.first, TX.today) < 60 ? '<span class="tag" data-tone="new">nuevo</span>'
      : (r.monthly > medM * 1.6 ? '<span class="tag" data-tone="up">peso</span>' : '');
    return '<div class="rec" id="rec-' + i + '" data-od-id="recurring-' + i + '">' +
      '<div><div class="rec__name">' + esc(r.desc) + ' ' + tag + '</div>' +
        '<div class="rec__meta">' + esc(r.cat) + ' · ' + esc(r.acct) + ' · cada ' + r.step + ' días</div></div>' +
      '<div class="rec__cell rec__cell--dim rec__cell--hide">' + DF_S.format(r.last) + '</div>' +
      '<div class="rec__cell rec__cell--dim">' + DF_S.format(r.next) + '</div>' +
      '<div class="rec__cell">' + money(r.monthly, TX.cur) + '</div></div>';
  }).join('')
    + (rest > 0
      ? '<div class="empty">Y ' + n0(rest) + ' cargo' + (rest === 1 ? '' : 's') + ' más que no entran en esta lista. Bajá el período o mirá el registro para verlos.</div>'
      : '')
    + (list.length ? '' : '<div class="empty">Ningún cargo mensual repetido. Puede ser que falten movimientos.</div>'));
  $('#orbita-list').id = 'orbita-list';
  set($('#orbita-note'), 'Un cargo entra acá si tu extracto lo repite <b style="color:var(--fg);font-weight:500">al menos tres veces, con importes estables y siempre en la misma fecha</b>. ' +
    'La columna de la derecha es el costo mensual prorrateado, no el del último cobro. No adivino suscripciones que no aparecen en tus movimientos.' +
    /* Las dos monedas no se suman en ninguna parte de la app: sin un cambio
       en el extracto, la cifra combinada sería inventada. */
    (function(){
      const oth = TX.currencies.filter(c => c !== TX.cur).map(c => ({ c:c, n:recs.filter(r => r.cur === c).length })).filter(x => x.n);
      return oth.length
        ? ' La otra moneda sí tiene cargos recurrentes: <b style="color:var(--fg);font-weight:500">' +
          oth.map(x => x.c + ', ' + n0(x.n)).join(' y ') + '</b>. No entran en esta cifra porque el extracto no trae un cambio entre monedas.'
        : '';
    })());
  drawTrend();
}
export { renderOrbita };
