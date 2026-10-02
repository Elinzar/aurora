import { push, say } from '../agent/places.js';
import { closeIntake, renderIntake, toast } from './intake.js';
import { go } from './nav.js';
import { save } from './wire.js';
import { analyse } from '../data/analytics.js';
import { ingestText } from '../data/ingest.js';
import { TX, reindex } from '../data/state.js';
import { esc } from '../dom/writer.js';
import { moneyC, n0, perLong } from '../format.js';
import { $ } from '../util/dom.js';
/* APP/FILES */











function readFile(f){
  if(!f) return;
  const fr = new FileReader();
  fr.onload = () => {
    let rows = null, err = null;
    try { rows = ingestText(String(fr.result), f.name.replace(/\.[^.]+$/, '')); }
    catch(e){ err = e; }
    if(err || !rows){
      toast('No pude leer el archivo' + (err ? ': ' + err.message : '') + '.');
      push('msg--sys', 'Sistema', esc('No pude leer <b>' + esc(f.name) + '</b>' + (err ? ': ' + err.message : '') + '.'));
      return;
    }
    TX.txns = rows; TX.loaded = true; TX.source = f.name; TX.demo = false;
    reindex(); save(); closeIntake(); renderIntake(); go('pulso');
    toast(n0(rows.length) + ' movimientos leídos de ' + f.name);
    const an = analyse(30, TX.cur);
    setTimeout(() => say('Listo: leí <b>' + n0(rows.length) + '</b> movimientos de <b>' + esc(f.name) + '</b> en ' + TX.currencies.join(' y ') + '. ' +
      (an.income ? 'En ' + perLong(an.days) + ' entrá' + (an.income > 1000 ? 'n' : '') + ' ' + moneyC(an.income, an.cur) + ' y salís con ' + moneyC(an.spend, an.cur) + '.' : 'No veo ingresos en el período.') +
      ' Decime <em>"¿en qué gasté más?"</em> o <em>"señalamé la palanca"</em>.'), 420);
  };
  fr.readAsText(f);
}
export { readFile };
