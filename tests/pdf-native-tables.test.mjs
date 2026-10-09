import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.document={createElement:()=>({getContext:()=>({measureText:text=>({width:String(text).length*5})})})};
const { pdfCandidates } = await import('../src/agent/sdk/pdf-native-tables.js');

const line=(page,row,y,entries)=>{
  const cells=entries.map(([x,text,w])=>({x,w:w??String(text).length*5,text:String(text)}));
  return {id:`p${page}-l${row}`,page,y,text:cells.map(cell=>cell.text).join(' '),cells};
};

test('selects booked account currency, excludes original amount and running balance, and keeps its source occurrence',()=>{
  const source={pages:1,lines:[
    line(1,1,760,[[40,'ACCOUNT CURRENCY: UYU']]),
    line(1,2,730,[[40,'DATE'],[130,'DESCRIPTION'],[330,'AMOUNT ORIGINAL USD'],[430,'AMOUNT UYU'],[520,'BALANCE']]),
    line(1,3,700,[[40,'2026-01-04'],[130,'HOTEL PURCHASE'],[330,'42.00'],[430,'1680.00'],[520,'9000.00']]),
    line(1,4,680,[[40,'2026-01-31'],[130,'TOTAL DEBITS'],[430,'1680.00'],[520,'9000.00']])
  ]};
  const candidates=[...pdfCandidates(source).entries()].filter(([key])=>key.split(':').length===3).map(([,candidate])=>candidate);
  assert.equal(candidates.length,1);
  assert.equal(candidates[0].date,'2026-01-04');
  assert.equal(candidates[0].description,'HOTEL PURCHASE');
  assert.equal(candidates[0].amount,1680);
  assert.equal(candidates[0].currency,'UYU');
  assert.equal(candidates[0].source.occurrence,2);
});

test('carries a strong table layout onto a headerless continuation page',()=>{
  const source={pages:2,lines:[
    line(1,1,760,[[40,'CURRENCY UYU']]),
    line(1,2,730,[[40,'DATE'],[130,'DESCRIPTION'],[360,'DEBIT'],[430,'CREDIT'],[500,'CURRENCY']]),
    line(1,3,700,[[40,'2026-01-02'],[130,'MARKET'],[360,'12.50'],[500,'UYU']]),
    line(2,1,760,[[40,'2026-01-03'],[130,'REFUND'],[430,'20.00'],[500,'UYU']])
  ]};
  const candidates=[...pdfCandidates(source).entries()].filter(([key])=>key.split(':').length===3).map(([,candidate])=>candidate).filter(candidate=>candidate.source.page);
  assert.deepEqual(candidates.map(candidate=>[candidate.date,candidate.description,candidate.amount,candidate.source.page,candidate.source.row,candidate.source.occurrence]),[
    ['2026-01-02','MARKET',-12.5,1,3,1],
    ['2026-01-03','REFUND',20,2,1,1]
  ]);
  assert.ok(candidates.every(candidate=>candidate.signedExplicit));
});

test('marks only the source rows that carry an explicit sign',()=>{
  const source={pages:1,lines:[
    line(1,1,760,[[40,'MONEDA: UYU']]),
    line(1,2,730,[[40,'DATE'],[130,'DESCRIPTION'],[370,'AMOUNT'],[500,'CURRENCY']]),
    line(1,3,700,[[40,'2026-01-02'],[130,'PURCHASE'],[370,'-12.50'],[500,'UYU']]),
    line(1,4,680,[[40,'2026-01-03'],[130,'REFUND'],[370,'20.00'],[500,'UYU']])
  ]};
  const candidates=[...pdfCandidates(source).entries()].filter(([key])=>key.split(':').length===3).map(([,candidate])=>candidate).filter(candidate=>candidate.source.page);
  assert.deepEqual(candidates.map(candidate=>[candidate.amount,candidate.signedExplicit,candidate.directionRequired]),[[-12.5,true,true],[20,false,true]]);

  const ambiguous={pages:1,lines:[
    line(1,1,760,[[40,'MONEDA: UYU']]),
    line(1,2,730,[[40,'DATE'],[130,'DESCRIPTION'],[370,'AMOUNT'],[500,'CURRENCY']]),
    line(1,3,700,[[40,'2026-01-02'],[130,'PURCHASE'],[370,'12.50'],[500,'UYU']])
  ]};
  const lone=[...pdfCandidates(ambiguous).entries()].filter(([key])=>key.split(':').length===3).map(([,candidate])=>candidate).find(candidate=>candidate.source.page);
  assert.equal(lone.signedExplicit,false);
  assert.equal(lone.directionRequired,true);
});

test('does not infer a currency from an unlabeled title or extract payment-slip rows',()=>{
  const noCurrency={pages:1,lines:[
    line(1,1,760,[[40,'Estado de cuenta USD']]),
    line(1,2,730,[[40,'DATE'],[130,'DESCRIPTION'],[370,'AMOUNT']]),
    line(1,3,700,[[40,'2026-01-02'],[130,'PURCHASE'],[370,'12.50']])
  ]};
  assert.equal(pdfCandidates(noCurrency).size,0);
  assert.equal(pdfCandidates(noCurrency).method,'vision-fallback');

  const paymentSlip={pages:1,lines:[
    line(1,1,760,[[40,'PAYMENT SLIP — DO NOT POST']]),
    line(1,2,730,[[40,'DATE'],[130,'DESCRIPTION'],[370,'AMOUNT'],[500,'CURRENCY']]),
    line(1,3,700,[[40,'2026-01-02'],[130,'PAYMENT DUE'],[370,'250.00'],[500,'UYU']])
  ]};
  assert.equal(pdfCandidates(paymentSlip).size,0);
});

test('preserves only explicitly labeled account metadata from the page preamble',()=>{
  const source={pages:1,lines:[
    line(1,1,760,[[40,'Banco Nacar Mutual']]),
    line(1,2,745,[[40,'Cuenta Corriente 5507']]),
    line(1,3,720,[[40,'MONEDA: UYU']]),
    line(1,4,690,[[40,'DATE'],[130,'DESCRIPTION'],[370,'AMOUNT'],[500,'CURRENCY']]),
    line(1,5,660,[[40,'2026-01-02'],[130,'SUPERMARKET'],[370,'-24.50'],[500,'UYU']])
  ]};
  const candidate=[...pdfCandidates(source).entries()].filter(([key])=>key.split(':').length===3).map(([,value])=>value)[0];
  assert.equal(candidate.account,'Banco Nacar Mutual - Cuenta Corriente 5507');
  assert.equal(candidate.accountExplicit,true);

  const noAccount={pages:1,lines:[
    line(1,1,760,[[40,'Banco Nacar Mutual — Estado de Cuenta 2026']]),
    line(1,2,730,[[40,'MONEDA: UYU']]),
    line(1,3,700,[[40,'DATE'],[130,'DESCRIPTION'],[370,'AMOUNT'],[500,'CURRENCY']]),
    line(1,4,670,[[40,'2026-01-02'],[130,'SUPERMARKET'],[370,'-24.50'],[500,'UYU']])
  ]};
  const anonymous=[...pdfCandidates(noAccount).entries()].filter(([key])=>key.split(':').length===3).map(([,value])=>value)[0];
  assert.equal(anonymous.account,'');
  assert.equal(anonymous.accountExplicit,false);
});
