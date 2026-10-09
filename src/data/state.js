import { day0 } from '../format.js';
/* DATA/STATE */


/* ================================================================
   7 · STATE
   ================================================================ */
const TX = { txns:[], loaded:false, source:'', demo:false, cur:'UYU', days:150, range:null, rangePreset:'150', view:'pulso' };
TX.today = day0(new Date());
TX.accounts = [];
TX.currencies = [];
function reindex(){
  const a = new Set(), c = new Set();
  TX.txns.forEach(t => { a.add(t.acct); c.add(t.cur); });
  TX.accounts = Array.from(a);
  TX.currencies = Array.from(c);
  if(TX.currencies.indexOf(TX.cur) < 0) TX.cur = TX.currencies[0] || 'UYU';
  TX.txns.sort((x, y) => y.date - x.date);
}
export { TX, reindex };
