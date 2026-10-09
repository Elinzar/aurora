/* Conciliación: el motor suma, nunca el modelo.
   ------------------------------------------------------------
   Reglas:
   1. La suma con signo por moneda la calcula esta función, siempre.
   2. El total impreso lo lee el documento (o el modelo lo transcribe) y entra
      como dato, no como resultado.
   3. Cada diferencia necesita una explicación declarada. Sin explicación, el
      archivo no se cierra y el lote no se escribe.
   4. El recibo ata el cálculo a las filas exactas. Un recibo de otras filas no
      sirve. Así el modelo tiene que usar la herramienta de cálculo. */

/** Redondeo a centavos, para no comparar 0.1+0.2 contra 0.3. */
export function cents(value){ return Math.round(Number(value)*100)/100; }

/** Suma con signo por moneda. `rows` usa {amount, currency}. */
export function sumByCurrency(rows){
  const byCurrency=new Map();
  for(const row of rows||[]){
    const currency=String(row?.currency||'').trim().toUpperCase();
    const amount=Number(row?.amount);
    if(!currency||!Number.isFinite(amount))continue;
    const entry=byCurrency.get(currency)||{currency,count:0,net:0,debits:0,credits:0};
    entry.count+=1;
    entry.net=cents(entry.net+amount);
    if(amount<0)entry.debits=cents(entry.debits+amount);
    else entry.credits=cents(entry.credits+amount);
    byCurrency.set(currency,entry);
  }
  return [...byCurrency.values()].sort((a,b)=>a.currency.localeCompare(b.currency));
}

/**
 * Compara la suma calculada contra los totales impresos.
 * @param {{currency:string,amount:number,count?:number,net?:number}[]} sums
 * @param {{currency:string,amount:number,label?:string,reason?:string}[]} printed
 * @param {{currency:string,amount:number,reason:string}[]} [declared] explicaciones declaradas
 */
export function compareTotals(sums,printed,declared=[]){
  const computed=new Map((sums||[]).map(entry=>[String(entry.currency).toUpperCase(),entry]));
  const rows=[];
  for(const total of printed||[]){
    const currency=String(total?.currency||'').trim().toUpperCase();
    const expected=Number(total?.amount);
    if(!currency||!Number.isFinite(expected))continue;
    const entry=computed.get(currency);
    const got=entry?cents(entry.net):0;
    const difference=cents(got-cents(expected));
    const explained=explanationFor(difference,currency,declared);
    rows.push({
      currency,
      label:String(total?.label||'').trim()||undefined,
      computed:got,
      printed:cents(expected),
      difference,
      count:entry?entry.count:0,
      explained:!!explained,
      explanation:explained?explained.reason:undefined
    });
  }
  const printedCurrencies=new Set(rows.map(row=>row.currency));
  const unprinted=(sums||[]).filter(entry=>!printedCurrencies.has(String(entry.currency).toUpperCase())).map(entry=>entry.currency);
  const unexplained=rows.filter(row=>row.difference!==0&&!row.explained);
  return {
    rows,
    unprinted_currencies:unprinted,
    balanced:unexplained.length===0,
    unexplained:unexplained.map(row=>({currency:row.currency,computed:row.computed,printed:row.printed,difference:row.difference})),
    message_es:unexplained.length
      ? unexplained.map(row=>`${row.currency}: las filas suman ${format(row.computed)} y el documento imprime ${format(row.printed)}; diferencia ${format(row.difference)}.`).join(' ')
      : rows.filter(row=>row.difference!==0).map(row=>`${row.currency}: diferencia explicada de ${format(row.difference)} (${row.explanation}).`).join(' ')
  };
}

function explanationFor(difference,currency,declared){
  if(difference===0)return null;
  for(const item of declared||[]){
    if(String(item?.currency||'').toUpperCase()!==currency)continue;
    if(cents(Number(item?.amount))!==cents(difference))continue;
    const reason=String(item?.reason||'').trim();
    if(reason)return {reason,amount:cents(Number(item.amount))};
  }
  return null;
}

function format(value){
  return new Intl.NumberFormat('es-UY',{minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(value)||0);
}

/** Huella canónica de un conjunto de filas. Ordena, así que no depende del orden. */
export function canonicalRows(rows){
  return (rows||[]).map(row=>[
    String(row?.date||''),
    String(row?.description||'').replace(/\s+/g,' ').trim(),
    cents(Number(row?.amount)).toFixed(2),
    String(row?.currency||'').toUpperCase(),
    String(row?.location||'')
  ].join('\u001f')).sort().join('\u001e');
}

/** Recibo: ata el cálculo a un archivo y a las filas exactas que se sumaron. */
export async function receiptFor(fileId,digest,rows,printed){
  const payload=[String(fileId||''),String(digest||''),canonicalRows(rows),
    (printed||[]).map(total=>`${String(total?.currency||'').toUpperCase()}=${cents(Number(total?.amount)).toFixed(2)}`).sort().join(',')].join('\u001d');
  try{
    const bytes=new TextEncoder().encode(payload);
    const hash=await crypto.subtle.digest('SHA-256',bytes);
    return [...new Uint8Array(hash)].map(value=>value.toString(16).padStart(2,'0')).join('').slice(0,32);
  }catch{
    /* Sin crypto.subtle el recibo no se puede emitir. Devolver una cadena
       distinta por llamada haría pasar un recibo inválido, así que el
       llamador recibe vacío y la compuerta rechaza. */
    return '';
  }
}
