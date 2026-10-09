/* Rebuild transaction tables from PDF.js text boxes and optional vector rules.
   The detector is deliberately deterministic and source-preserving: if the
   layout does not provide a confident header and row geometry, it returns no
   candidates so the caller can send the page to Vision. */
import { parseDate, parseNum } from '../../data/ingest.js';
import { plainText } from '../../util/text.js';
import { labelRole, profileFor } from './statement-profiles.js';

const CURRENCIES = ['UYU','USD','ARS','BRL','EUR'];
/* Un importe con centavos. Un número entero es una cuota, un código o un
   número de documento, no un importe. */
const CENTS_RE = /^[-+]?\d[\d.,]*[.,]\d{2}$/;
const DATE_PART_RE = /^\d{1,2}$/;
const CURRENCY_RE = new RegExp(`\\b(?:${CURRENCIES.join('|')})\\b`, 'i');
const SUMMARY_RE = /^(?:(?:opening|closing|previous|prior|ending|available|current|initial|final)\s+)?(?:balance|saldo)(?:\s+(?:opening|closing|previous|prior|ending|available|actual|anterior|inicial|final|de apertura|de cierre))?$|^(?:resumen|summary|subtotal|total(?:\s+(?:debits?|credits?|cargos?|abonos?|withdrawals?|payments?|anterior|actual|del periodo|del mes|a pagar|due))?|l[ií]mite|credit limit|fecha de vencimiento|due date|due amount|pago m[ií]nimo|minimum payment|financiaci[oó]n|interest due|payment slip|coupon|cup[oó]n de pago|pago a realizar)(?:\b|$)/i;
const NON_MOVEMENT_RE = /\b(?:not a movement table|account summary|payment slip|payment voucher|pago a realizar|cup[oó]n de pago|ticket de pago|boleta de pago)\b/i;

function normalized(value){
  return plainText(value).replace(/[^a-z0-9]+/g,' ').trim();
}
function rowNo(row){ return Number(String(row?.id||'').match(/-l(\d+)/)?.[1])||1; }
function lineText(row){ return String(row?.text||(row?.cells||[]).map(cell=>cell.text).join(' ')||''); }
function currencyOf(value){ return String(value||'').match(CURRENCY_RE)?.[0]?.toUpperCase()||''; }
function dateKey(value){ return `${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}`; }
function median(values){
  const sorted=values.filter(Number.isFinite).sort((a,b)=>a-b);
  if(!sorted.length)return 0;
  const middle=Math.floor(sorted.length/2);
  return sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2;
}

/* PDF.js can return one text item per word, glyph run, or styled fragment.
   Join only close boxes on the same visual baseline; keep their outer box so
   variable-width descriptions still belong to the column where they start. */
function textBoxes(row){
  const raw=(row.cells||[]).filter(cell=>String(cell.text||'').trim()).map(cell=>({
    text:String(cell.text||'').trim(),x:Number(cell.x)||0,w:Math.max(0,Number(cell.w)||0)
  })).sort((a,b)=>a.x-b.x);
  const em=median(raw.map(cell=>cell.w/Math.max(1,cell.text.length)))||5;
  const joinGap=Math.max(1.5,Math.min(9,em*0.78));
  const boxes=[];
  for(const cell of raw){
    const previous=boxes[boxes.length-1],right=previous?previous.x+previous.w:-Infinity;
    if(previous&&cell.x-right<=joinGap){
      const separator=previous.text&&!/\s$/.test(previous.text)&&!/^\s/.test(cell.text)&&cell.x-right>em*0.12?' ':'';
      previous.text+=separator+cell.text;
      previous.w=Math.max(previous.w,cell.x+cell.w-previous.x);
    }else boxes.push({...cell});
  }
  return boxes;
}
function roleOf(value){
  const text=normalized(value);
  if(/^(?:date|fecha|fec|fecha operacion|fecha valor|transaction date|operation date|value date|posted date)$/.test(text))return 'date';
  if(/^(?:description|descripcion|desc|detalle|concepto|glosa|merchant|comercio|movement|movimiento|particulars?|memo|reference)$/.test(text))return 'description';
  if(/^(?:debit|debitos?|debito|cargo|retiro|withdrawal|withdrawals|charge|charges)$/.test(text))return 'debit';
  if(/^(?:credit|creditos?|credito|abono|haber|deposit|deposits|refund|refunds)$/.test(text))return 'credit';
  if(/^(?:currency|currency code|moneda|divisa|cur|ccy)$/.test(text))return 'currency';
  if(/^(?:account|cuenta|tarjeta|producto|product|card)$/.test(text))return 'account';
  if(/^(?:balance|saldo|running balance|available balance|balance anterior)$/.test(text))return 'balance';
  if(/^(?:amount|importe|monto|valor|transaction amount|purchase amount)(?: (?:uyu|usd|ars|brl|eur))?$/.test(text))return 'amount';
  if(/^(?:amount|importe|monto|valor|transaction amount|purchase amount) (?:original|origen|foreign|extranjero)(?: (?:uyu|usd|ars|brl|eur))?$/.test(text))return 'amount';
  return '';
}
function isCurrencyCell(text){return CURRENCIES.includes(String(text||'').trim().toUpperCase());}
function cellCenter(cell){return cell.x+(cell.w||0)/2;}
function currencySubheader(rows,index,headerCells){
  const current=rows[index];
  for(let offset=1;offset<=2;offset++){
    const next=rows[index+offset];if(!next)break;
    const gap=Math.abs(Number(current.y)-Number(next.y));
    if(!Number.isFinite(gap)||gap>30)break;
    const boxes=textBoxes(next);
    if(!boxes.length||!boxes.every(box=>isCurrencyCell(box.text)))continue;
    const matches=new Map();
    for(const box of boxes){
      let best=null,bestDistance=Infinity;
      for(const header of headerCells){
        if(!['amount','debit','credit'].includes(header.role))continue;
        const distance=Math.abs(cellCenter(box)-cellCenter(header.box));
        const limit=Math.max(18,(header.box.w+box.w)/2+8);
        if(distance<=limit&&distance<bestDistance){best=header;bestDistance=distance;}
      }
      if(best)matches.set(best,box.text.toUpperCase());
    }
    if(matches.size)return {rows:next.rows?.length?next.rows:[rowNo(next)],matches,split:true};
  }
  return {rows:[],matches:new Map(),split:false};
}
function accountCurrencyFrom(text){
  const normalizedText=String(text||'');
  /* Un título como «Extracto de cuenta UYU» declara la moneda del documento
     pegada a la palabra cuenta. El código tiene que venir inmediatamente
     después, así que un número de cuenta no se lee como moneda. */
  const match=normalizedText.match(/\b(?:account\s+currency|statement\s+currency|currency|moneda|divisa|cuenta(?:\s+en)?)\s*(?:[:#=–—-]\s*)?\b(UYU|USD|ARS|BRL|EUR)\b/i);
  return match?.[1]?.toUpperCase()||'';
}
function accountMetadataFrom(lines,profile){
  const rows=(Array.isArray(lines)?lines:String(lines||'').split(/\n/)).map(value=>String(value||'').replace(/\s+/g,' ').trim()).filter(Boolean);
  /* El perfil conoce la forma de la cuenta de ese banco; el encabezado se lee
     con su patrón antes que con los genéricos. */
  if(profile?.account instanceof RegExp){
    for(const text of rows){
      const match=text.match(profile.account);
      if(match)return String(match[0]).replace(/\s+/g,' ').trim();
    }
  }
  for(let i=0;i<rows.length;i++){
    const text=rows[i];
    const match=text.match(/\b(?:cuenta|account)\s+(?:corriente|de ahorro|ahorro|checking|savings)\s*[:#=.-]?\s*(?:(?:n(?:[úu]mero|ro)?|no\.?|number|#)\s*[:#=.-]?\s*)?(\d{3,})/i)
      ||text.match(/\b(?:cuenta|account)\s*(?:n(?:[úu]mero|ro)?|no\.?|number|#)\s*[:#=.-]?\s*(\d{3,})/i)
      ||text.match(/\b(?:tarjeta|card)\b.{0,24}(?:[*•xX-]{2,})?\s*(\d{4,})\b/i);
    if(!match)continue;
    const issuer=rows.slice(Math.max(0,i-3),i).reverse().find(value=>/\b(?:banco|bank)\b/i.test(value));
    if(/\b(?:banco|bank)\b/i.test(text))return text;
    return issuer?`${issuer} - ${text}`:text;
  }
  return '';
}
function makeColumns(row,index,rows,metadataCurrency='',metadataAccount=''){
  const boxes=textBoxes(row),headerCells=[];
  for(const box of boxes){
    /* Un perfil puede nombrar una columna que el detector genérico no
       reconoce, como `Importe U$S`. El perfil manda sobre la etiqueta. */
    const named=labelRole(box.text);
    const role=named?.role||roleOf(box.text);
    if(!role)continue;
    if(named&&named.role==='summary')continue;
    headerCells.push({role,label:box.text,box,currencyHint:named?.currency||currencyOf(box.text),original:named?.original===true||/\b(?:original|origen|foreign|extranjero|foreign currency)\b/i.test(box.text),posted:/\b(?:posted|booked|contabilizad[oa]|asentad[oa]|account currency|moneda cuenta)\b/i.test(box.text)});
  }
  const date=headerCells.filter(column=>column.role==='date');
  const description=headerCells.filter(column=>column.role==='description');
  const amounts=headerCells.filter(column=>['amount','debit','credit'].includes(column.role));
  if(date.length!==1||description.length!==1||!amounts.length)return null;
  const sub=currencySubheader(rows,index,headerCells);
  for(const column of amounts){
    const fragment=sub.matches.get(column);
    if(fragment)column.currencyHint=fragment;
    column.currencyHint ||= currencyOf(column.label);
  }
  const all=headerCells.slice().sort((a,b)=>a.box.x-b.box.x||a.role.localeCompare(b.role));
  const valueColumns=amounts.slice().sort((a,b)=>a.box.x-b.box.x);
  const columns={all,date:date[0],description:description[0],amounts:valueColumns,currency:headerCells.filter(column=>column.role==='currency'),account:headerCells.filter(column=>column.role==='account'),balance:headerCells.filter(column=>column.role==='balance'),splitHeader:sub.split,subheaderRows:sub.rows,metadataCurrency,metadataAccount};
  if(columns.currency.length>1||columns.account.length>1)return null;
  return columns;
}
function boundsFor(column,all){
  const index=all.indexOf(column),left=index>0?(all[index-1].box.x+all[index].box.x+all[index-1].box.w)/2:column.box.x-12;
  const right=index+1<all.length?(all[index].box.x+all[index].box.w+all[index+1].box.x)/2:column.box.x+column.box.w+80;
  return {left,right};
}
function textFor(row,column,all,{numeric=false,floor=-Infinity}={}){
  if(!column)return '';
  const boxes=textBoxes(row),bounds=boundsFor(column,all),font=median(boxes.map(box=>box.w/Math.max(1,box.text.length)))||5,margin=Math.max(8,font*2.5);
  const matches=boxes.map(box=>{
    const marker=/^(?:[+-]|CR|DR)$/i.test(box.text.trim());
    if(numeric&&!Number.isFinite(parseNum(box.text))&&!currencyOf(box.text)&&!marker)return null;
    const start=box.x,inside=start>=bounds.left-margin&&start<bounds.right+margin;
    /* Un renglón sin columnas separadas no puede dejar caer la fecha dentro
       de la descripción. */
    if(inside&&start<floor)return null;
    if(!inside)return null;
    const align=column.role==='amount'||column.role==='debit'||column.role==='credit'||column.role==='balance'
      ?Math.abs((box.x+box.w)-(column.box.x+column.box.w))*0.35+Math.abs(box.x-column.box.x)*0.65
      :Math.abs(box.x-column.box.x);
    const outside=start<bounds.left?bounds.left-start:start>=bounds.right?start-bounds.right:0;
    return {box,score:align+outside*2};
  }).filter(Boolean).sort((a,b)=>a.score-b.score);
  if(!matches.length)return '';
  if(numeric){
    const best=matches[0],near=matches.filter(item=>Math.abs(item.box.x-best.box.x)<=Math.max(20,font*4)&&item.score<=best.score+Math.max(14,font*3));
    return near.sort((a,b)=>a.box.x-b.box.x).map(item=>item.box.text.trim()).join(' ').trim();
  }
  const selected=matches.filter(item=>item.score<=matches[0].score+Math.max(18,font*5));
  return selected.sort((a,b)=>a.box.x-b.box.x).map(item=>item.box.text.trim()).join(' ').trim();
}
function moneyOf(text){
  const currency=currencyOf(text),value=currency?String(text).replace(new RegExp(`\\b${currency}\\b`,'ig'),'').trim():String(text||'').trim();
  let amount=parseNum(value);
  if(/^\s*DR\b/i.test(value))amount=-Math.abs(amount);
  if(/^\s*CR\b/i.test(value))amount=Math.abs(amount);
  return {amount,currency,value};
}
function explicitSign(value){return /^[\s(]*[+-]|[+-]\s*$|\([^()]+\)|\b(?:CR|DR)\b/i.test(String(value||''));}
/* Fecha impresa como `23 08 26`, sin separadores. */
function spacedDate(text){
  const match=String(text||'').match(/^\s*(\d{1,2})\s+(\d{1,2})\s+(\d{2,4})\b/);
  if(!match)return parseDate(text);
  const day=+match[1],month=+match[2];
  let year=+match[3];
  if(year<100)year+=year<70?2000:1900;
  if(month<1||month>12||day<1||day>31)return null;
  const date=new Date(year,month-1,day);
  return Number.isFinite(date.getTime())&&date.getDate()===day?date:null;
}
/* Agrupa bordes derechos próximos: los importes de una columna terminan en la
   misma x. */
function clusterByEdge(boxes,tolerance=6){
  const clusters=[];
  for(const box of boxes.slice().sort((a,b)=>(a.x+a.w)-(b.x+b.w))){
    const edge=box.x+box.w,last=clusters[clusters.length-1];
    if(last&&Math.abs(edge-last.edge)<=tolerance){
      last.items.push(box);
      last.edge=(last.edge*(last.items.length-1)+edge)/last.items.length;
      last.left=Math.min(last.left,box.x);
      last.right=Math.max(last.right,edge);
    }else clusters.push({edge,left:box.x,right:edge,items:[box]});
  }
  return clusters;
}
/* Un diseño sin cabecera de tabla, como la tarjeta Itaú: las columnas de
   importe se reconocen por la geometría y el orden lo declara el perfil. La
   conciliación contra el total impreso prueba después que el orden es el
   correcto. */
function rowHasDate(row){
  const boxes=textBoxes(row);
  if(boxes.some(box=>/^\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}$/.test(box.text)))return true;
  return boxes.filter(box=>DATE_PART_RE.test(box.text)).length>=3;
}
function positionalColumns(rows,profile,documentAccount=''){
  const spec=profile?.positional;
  if(!spec||!Array.isArray(spec.amounts)||!spec.amounts.length)return null;
  /* Sólo los renglones con fecha forman columnas de importe. Así el recargo
     del encabezado y el bloque de porcentajes no se confunden con una
     columna. */
  const body=rows.filter(rowHasDate);
  if(body.length<3)return null;
  const boxes=body.flatMap(row=>textBoxes(row).map(box=>({...box,row})));
  const money=boxes.filter(box=>CENTS_RE.test(box.text));
  if(money.length<spec.amounts.length*2)return null;
  const clusters=clusterByEdge(money).filter(cluster=>cluster.items.length>=3);
  if(clusters.length!==spec.amounts.length)return null;
  const firstAmountLeft=clusters[0].left;
  /* La fecha son los tres grupos cortos de la izquierda. Un `4` suelto en
     medio de una descripción no puede correr el borde de la columna. */
  const dateClusters=clusterByEdge(boxes.filter(box=>DATE_PART_RE.test(box.text)&&box.x<firstAmountLeft),4)
    .filter(cluster=>cluster.items.length>=3).slice(0,3);
  if(dateClusters.length<3)return null;
  const dateLeft=Math.min(...dateClusters.map(cluster=>cluster.left)),dateRight=Math.max(...dateClusters.map(cluster=>cluster.right));
  if(!(dateRight>dateLeft))return null;
  const date={role:'date',label:'fecha',box:{x:dateLeft,w:Math.max(8,dateRight-dateLeft)}};
  const words=boxes.filter(box=>box.x>dateRight+2&&box.x<firstAmountLeft-4&&!CENTS_RE.test(box.text));
  if(!words.length)return null;
  /* La cuota ocupa una columna propia y se reconoce por repetirse: `2030`.
     No mueve el borde de la descripción; sólo se quita del texto. */
  const quotaClusters=clusterByEdge(words.filter(box=>/^\d{3,6}$/.test(box.text)),6).filter(cluster=>cluster.items.length>=3);
  const quotaText=[...new Set((quotaClusters[0]?.items||[]).map(box=>box.text))];
  const description={role:'description',label:'detalle',box:{x:dateRight,w:Math.max(8,firstAmountLeft-dateRight-2)}};
  const stripDescription=quotaText.length?new RegExp('^(?:'+quotaText.map(escapeRegExp).join('|')+')\\s+'):undefined;
  const amounts=clusters.map((cluster,index)=>{
    const column=spec.amounts[index]||{role:'amount'};
    return {role:'amount',label:column.role,box:{x:cluster.left,w:Math.max(6,cluster.right-cluster.left)},currencyHint:column.currency||'',original:column.role==='original'};
  });
  const all=[date,description,...amounts].sort((a,b)=>a.box.x-b.box.x);
  return {
    all,date,description,amounts,currency:[],account:[],balance:[],splitHeader:false,subheaderRows:[],
    metadataCurrency:profile.currency||'',metadataAccount:documentAccount,dateParser:profile.dateStyle==='spaced'?spacedDate:undefined,
    dateSpan:true,spanText:true,stripDescription,
    exclude:profile.exclude||[],excludeLine:profile.excludeLine||[],totalLabels:(profile.totals||[]).map(total=>total.label).filter(Boolean),
    undated:profile.undated||'',positional:true
  };
}
function escapeRegExp(value){ return String(value).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'); }
/* Texto de una columna por ancho: todo lo que cae dentro. En un diseño sin
   columnas separadas, un separador perdido no puede comerse el año ni el
   final de una descripción. */
function spanText(row,column,padding=2){
  if(!column?.box)return '';
  const left=column.box.x-padding,right=column.box.x+column.box.w+padding;
  return textBoxes(row).filter(box=>box.x>=left&&box.x<right).sort((a,b)=>a.x-b.x).map(box=>box.text.trim()).filter(Boolean).join(' ').trim();
}
function summaryDescription(description){return SUMMARY_RE.test(normalized(description));}
function sourceRowData(row,columns){
  const dateText=columns.dateSpan?spanText(row,columns.date):textFor(row,columns.date,columns.all);
  const date=columns.dateParser?columns.dateParser(dateText):parseDate(dateText);
  let description=columns.spanText?spanText(row,columns.description,0):textFor(row,columns.description,columns.all);
  if(columns.stripDescription)description=description.replace(columns.stripDescription,'');
  const currencyText=textFor(row,columns.currency[0],columns.all);
  const rowCurrency=currencyOf(currencyText)||columns.metadataCurrency;
  const values=columns.amounts.map(column=>{
      const raw=textFor(row,column,columns.all,{numeric:true});
    if(!raw)return null;
    const parsed=moneyOf(raw);
    if(!Number.isFinite(parsed.amount))return null;
    return {column,raw,amount:parsed.amount,currency:column.currencyHint||parsed.currency||rowCurrency,clean:CENTS_RE.test(raw.trim())};
  }).filter(Boolean);
  values.forEach((value,index)=>value.occurrence=index+1);
  return {date,dateText,description:description.trim(),rowCurrency,values};
}
function repeatedHeader(row,columns){
  const data=sourceRowData(row,columns);
  if(data.date||data.values.length)return false;
  const text=normalized(row.text||'');
  return /\b(?:date|fecha)\b/.test(text)&&/\b(?:description|descripcion|detalle)\b/.test(text)&&/\b(?:amount|importe|monto|debit|credit|debito|credito)\b/.test(text);
}
function isSummaryIntro(text){return NON_MOVEMENT_RE.test(String(text||''));}
function ruleSegments(source,page){
  const segments=(source.rules||[]).filter(rule=>Number(rule.page)===page).map(rule=>{
    const x1=Number(rule.x1),x2=Number(rule.x2),y1=Number(rule.y1),y2=Number(rule.y2);
    if(![x1,x2,y1,y2].every(Number.isFinite))return null;
    const dx=Math.abs(x2-x1),dy=Math.abs(y2-y1);
    if(dx<32&&dy<32)return null;
    if(Math.min(dx,dy)>2.5)return null;
    return {x1,y1,x2,y2,vertical:dx<=2.5,horizontal:dy<=2.5,length:Math.max(dx,dy)};
  }).filter(Boolean);
  const snap=(list,key)=>{
    const sorted=list.slice().sort((a,b)=>a[key]-b[key]),out=[];
    for(const segment of sorted){
      const value=(segment[key]+segment[key==='x1'?'x2':'y2'])/2,last=out[out.length-1];
      if(last&&Math.abs(value-last.value)<=2.5){last.items.push(segment);last.value=last.items.reduce((sum,item)=>sum+(item[key]+item[key==='x1'?'x2':'y2'])/2,0)/last.items.length;}
      else out.push({value,items:[segment]});
    }
    return out.map(group=>{
      const range=group.items.map(item=>key==='x1'?[item.y1,item.y2]:[item.x1,item.x2]).flat();
      return {value:group.value,min:Math.min(...range),max:Math.max(...range),items:group.items};
    });
  };
  const vertical=snap(segments.filter(item=>item.vertical),'x1');
  const horizontal=snap(segments.filter(item=>item.horizontal),'y1');
  return {vertical,horizontal};
}
function vectorSupport(rules,columns,rows){
  if(!rules.vertical.length&&!rules.horizontal.length)return false;
  const headerY=Number(rows[0]?.y),lastY=Number(rows[rows.length-1]?.y);
  const yMin=Math.min(headerY,lastY),yMax=Math.max(headerY,lastY);
  const vertical=rules.vertical.filter(line=>line.max>=yMin-16&&line.min<=yMax+16&&line.max-line.min>=30);
  const nearColumn=vertical.filter(line=>columns.all.some(column=>Math.abs(line.value-column.box.x)<=22||Math.abs(line.value-(column.box.x+column.box.w))<=22));
  const horizontal=rules.horizontal.filter(line=>line.value>=yMin-30&&line.value<=yMax+30&&line.max-line.min>=70);
  return (nearColumn.length>=2&&horizontal.length>=2)||horizontal.length>=3;
}
function headerScore(columns,headerRows,bodyRows,vector){
  const sample=bodyRows.slice(0,10).map(row=>sourceRowData(row,columns)).filter(data=>data.date&&data.description&&!summaryDescription(data.description)&&data.values.length);
  const allSamples=bodyRows.slice(0,10).map(row=>sourceRowData(row,columns)).filter(data=>data.values.length);
  const rolePoints=0.30+0.14+0.13;
  const validRows=Math.min(sample.length,3)*0.09;
  const numericDensity=allSamples.length?Math.min(1,sample.length/allSamples.length)*0.08:0;
  const currencyEvidence=(columns.currency.length||columns.metadataCurrency||columns.amounts.some(column=>column.currencyHint))?0.10:0;
  const geometry=(columns.all.length>=4?0.07:0)+(columns.splitHeader?0.04:0)+(vector?0.08:0);
  const confidence=Math.min(0.99,rolePoints+validRows+numericDensity+currencyEvidence+geometry);
  return {confidence,sampleCount:sample.length};
}
function pageRowsByPage(source){
  const pages=new Map();
  for(const row of source.lines||[]){const page=Number(row.page)||1;if(!pages.has(page))pages.set(page,[]);pages.get(page).push(row);}
  for(const rows of pages.values())rows.sort((a,b)=>rowNo(a)-rowNo(b));
  return pages;
}
function candidateColumns(columns,values,hasFlow,description,accountCurrency){
  if(hasFlow){
    const flow=values.filter(value=>value.column.role==='debit'||value.column.role==='credit');
    if(flow.length)return flow;
    return [];
  }
  let selected=values.filter(value=>!value.column.original);
  if(accountCurrency){
    const accountValues=selected.filter(value=>value.currency===accountCurrency||(!value.currency&&value.column.role!=='amount'));
    if(accountValues.length===1)return accountValues;
    if(accountValues.length>1)return accountValues;
    if(selected.length>1)return [];
    if(selected.length===1&&selected[0].currency&&selected[0].currency!==accountCurrency)return [];
  }
  if(selected.some(value=>value.column.posted))selected=selected.filter(value=>value.column.posted);
  return selected;
}
function descriptionOnly(row,columns){
  const description=textFor(row,columns.description,columns.all);
  if(!description)return '';
  const boxes=textBoxes(row),bounds=boundsFor(columns.description,columns.all),margin=12;
  const only=boxes.every(box=>box.x>=bounds.left-margin&&box.x<bounds.right+margin);
  return only?description.trim():'';
}
function processTable({page,rows,index,endIndex,columns,confidence,vector,output,skipped,excluded}){
  const firstBody=index+1;
  let lastCandidates=[],lastY=null,lastDate=null;
  const accountCurrency=columns.metadataCurrency;
  const exclude=columns.exclude||[];
  /* Un renglón puede imprimir la fecha y el importe en una línea, y el
     detalle en las líneas de al lado. Cada línea suelta se asigna al
     renglón con fecha más cercano, arriba o abajo. */
  const blocks=new Map();
  {
    const dated=[],loose=[];
    for(let i=firstBody;i<endIndex;i++){
      const row=rows[i];
      if(columns.subheaderRows.includes(rowNo(row)))continue;
      if((columns.excludeLine||[]).some(re=>re.test(lineText(row))))continue;
      const data=sourceRowData(row,columns);
      if(data.values.length){if(data.date)dated.push(i);continue;}
      const text=descriptionOnly(row,columns);
      if(text&&text.length<=60)loose.push({index:i,y:Number(row.y),text});
    }
    for(const item of loose){
      let best=null,bestDistance=Infinity;
      for(const at of dated){
        const distance=Math.abs(Number(rows[at].y)-item.y);
        if(distance<bestDistance){best=at;bestDistance=distance;}
      }
      if(best===null||bestDistance>40)continue;
      if(!blocks.has(best))blocks.set(best,{above:[],below:[]});
      blocks.get(best)[item.index<best?'above':'below'].push(item);
    }
  }
  /* Una columna de importes que imprime el signo en algún renglón es una
     columna con signo: el renglón sin signo es positivo. Una columna de
     valores absolutos no dice el sentido, y esa fila se rechaza. */
  const signedColumns=new Set();
  for(let i=firstBody;i<endIndex;i++){
    const row=rows[i];
    if(columns.subheaderRows.includes(rowNo(row)))continue;
    if((columns.excludeLine||[]).some(re=>re.test(lineText(row))))continue;
    for(const value of sourceRowData(row,columns).values) if(explicitSign(value.raw))signedColumns.add(value.column);
  }
  for(let i=firstBody;i<endIndex;i++){
    const row=rows[i];
    if(columns.subheaderRows.includes(rowNo(row)))continue;
    if(repeatedHeader(row,columns)){lastCandidates=[];lastY=null;continue;}
    /* Una nota impresa, como el detalle de la reducción de IVA, no es un
       movimiento aunque tenga un importe en la misma línea. */
    if((columns.excludeLine||[]).some(re=>re.test(lineText(row))))continue;
    const data=sourceRowData(row,columns),rowNumber=rowNo(row);
    /* Las líneas sueltas ya se asignaron por bloque. */
    if(!data.values.length)continue;
    /* Un renglón sin fecha, como el seguro de vida, hereda la fecha del
       renglón anterior. La nota lo dice: la fecha es conocida, no inventada. */
    let undatedNote='';
    const cleanValues=data.values.every(value=>value.clean);
    if(!data.date&&columns.undated==='previous-row'&&data.description&&lastDate&&cleanValues){data.date=lastDate;undatedNote='fecha tomada del renglón anterior; el documento no la imprime';}
    const block=blocks.get(i);
    const relatedRows=block?[...block.above,...block.below].map(item=>rowNo(rows[item.index])):[];
    if(block)data.description=[...block.above,...block.below].reduce((text,item)=>`${text} ${item.text}`,data.description).trim();
    /* Un renglón con importe que no llega a movimiento no puede aportar
       tampoco el recargo del encabezado. */
    if(!data.date||!data.description){skipped?.add(`${page}:${rowNumber}`);lastCandidates=[];lastY=null;continue;}
    /* El renglón que imprime un total declarado no es un movimiento. */
    if(summaryDescription(data.description)||exclude.some(re=>re.test(data.description))||(columns.totalLabels||[]).some(re=>re.test(data.description))){skipped?.add(`${page}:${rowNumber}`);excluded?.add(`${page}:${rowNumber}`);lastCandidates=[];lastY=null;continue;}
    const hasFlow=columns.amounts.some(column=>column.role==='debit'||column.role==='credit');
    const selected=candidateColumns(columns,data.values,hasFlow,data.description,accountCurrency);
    if(!selected.length){skipped?.add(`${page}:${rowNumber}`);lastCandidates=[];lastY=Number(row.y);continue;}
    lastCandidates=[];
    for(const value of selected){
      if(!value.currency)continue;
      const column=value.column;
      const amount=column.role==='debit'?-Math.abs(value.amount):column.role==='credit'?Math.abs(value.amount):value.amount;
      const candidate={
        date:dateKey(data.date),description:data.description,amount,currency:value.currency,
        account:textFor(row,columns.account[0],columns.all)||columns.metadataAccount,
        accountExplicit:columns.account.length===1||!!columns.metadataAccount,
        signedExplicit:column.role==='debit'||column.role==='credit'||explicitSign(value.raw),
        /* Si la fuente imprime el signo, el signo ya está en la fuente. El
           modelo sólo decide el sentido cuando el documento no lo dice. */
        directionRequired:column.role==='amount'&&!explicitSign(value.raw)&&!signedColumns.has(column),
        notes:undatedNote||undefined,
        method:vector?'pdfjs-lattice-columns':columns.splitHeader?'pdfjs-stream-split-header':'pdfjs-stream-columns',
        confidence,
        source:{page,row:rowNumber,occurrence:value.occurrence,...(relatedRows.length?{related_rows:relatedRows}:{})}
      };
      output.set(`${page}:${rowNumber}:${value.occurrence}`,candidate);
      if(value.occurrence===1)output.set(`${page}:${rowNumber}`,candidate);
      lastCandidates.push(candidate);
    }
    if(data.date)lastDate=data.date;
    lastY=Number(row.y);
  }
}

/** Return candidates keyed by page/line/physical value column. */
export function pdfCandidates(source){
  const byRef=new Map(),pages=pageRowsByPage(source),allRows=[...(source.lines||[])].sort((a,b)=>(Number(a.page)||1)-(Number(b.page)||1)||rowNo(a)-rowNo(b));
  const firstCurrencyIndex=allRows.findIndex(row=>makeColumns(row,0,[row])!==null);
  const documentIntro=allRows.slice(0,firstCurrencyIndex<0?28:firstCurrencyIndex).map(lineText);
  /* El perfil se elige con el texto completo: una firma de encabezado puede
     estar en cualquier página. */
  const profile=profileFor(allRows.map(lineText).join('\n'));
  const documentCurrency=accountCurrencyFrom(documentIntro.join(' '))||profile?.currency||'';
  /* Si el documento no declara la cuenta y el perfil no la conoce, la cuenta
     de estas filas es el archivo del que salieron: una etiqueta legible, no
     un numero inventado. */
  const documentAccount=accountMetadataFrom(documentIntro,profile)||String(source?.name||'').trim();
  /* Las columnas de un diseño sin cabecera se miden una vez para todo el
     documento: una página con pocos renglones no puede formar sus propias
     columnas. */
  const positional=profile?.positional?positionalColumns(allRows,profile,documentAccount):null;
  const skippedRows=new Set(),excludedRows=new Set();
  let carriedColumns=null,carriedCurrency=documentCurrency,carriedAccount=documentAccount;
  for(const [page,rows] of pages){
    const pageCandidates=[];
    const models=[];
    for(let index=0;index<rows.length;index++){
      const intro=rows.slice(0,index).map(lineText).join(' ');
      const pageCurrency=accountCurrencyFrom(intro)||carriedCurrency;
      const pageAccount=accountMetadataFrom(rows.slice(0,index).map(lineText),profile)||carriedAccount;
      const columns=makeColumns(rows[index],index,rows,pageCurrency,pageAccount);
      if(!columns)continue;
      columns.exclude=profile?.exclude||[];
      columns.excludeLine=profile?.excludeLine||[];
      columns.totalLabels=(profile?.totals||[]).map(total=>total.label).filter(Boolean);
      columns.undated=profile?.undated||'';
      const nextHeader=rows.findIndex((row,at)=>at>index&&makeColumns(row,at,rows,pageCurrency));
      const endIndex=nextHeader<0?rows.length:nextHeader;
      const body=rows.slice(index+1,endIndex);
      const rules=ruleSegments(source,page),vector=vectorSupport(rules,columns,[rows[index],...body]);
      const score=headerScore(columns,rows.slice(index,index+1),body,vector);
      const stoppedIntro=isSummaryIntro(intro);
      models.push({index,endIndex,columns,body,vector,confidence:score.confidence,sampleCount:score.sampleCount,stoppedIntro});
    }
    const plausible=models.filter(model=>model.confidence>=0.72&&model.sampleCount>0&&!model.stoppedIntro);
    for(const model of plausible){
      processTable({page,rows,index:model.index,endIndex:model.endIndex,columns:model.columns,confidence:model.confidence,vector:model.vector,output:byRef,skipped:skippedRows,excluded:excludedRows});
      pageCandidates.push(model);
      carriedColumns=model.columns;
      carriedCurrency=model.columns.metadataCurrency||carriedCurrency;
      carriedAccount=model.columns.metadataAccount||carriedAccount;
    }
    /* Un diseño sin cabecera de tabla, como la tarjeta Itaú. Las columnas se
       reconocen por geometría y el perfil declara su orden. */
    if(!plausible.length&&positional){
      const body=rows.map(row=>sourceRowData(row,positional)).filter(data=>data.date&&data.description&&data.values.length);
      if(body.length){
        const rules=ruleSegments(source,page),vector=vectorSupport(rules,positional,rows);
        processTable({page,rows,index:-1,endIndex:rows.length,columns:positional,confidence:Math.min(0.92,0.80+Math.min(body.length,5)*0.02+(vector?0.04:0)),vector,output:byRef,skipped:skippedRows,excluded:excludedRows});
        continue;
      }
    }
    /* A page can continue a table without repeating its header. Reuse the
       last strong layout only when the same x positions still support dated,
       described rows with numeric values. */
    if(!plausible.length&&carriedColumns){
      const continuation={...carriedColumns,metadataCurrency:carriedCurrency,metadataAccount:carriedAccount};
      const body=rows.map(row=>sourceRowData(row,continuation)).filter(data=>data.date&&data.description&&!summaryDescription(data.description)&&data.values.length);
      const carriesCurrency=continuation.currency.length||continuation.metadataCurrency||continuation.amounts.some(column=>column.currencyHint);
      if(body.length>=2||(body.length===1&&carriesCurrency)){
        const rules=ruleSegments(source,page),vector=vectorSupport(rules,continuation,rows);
        const continuationConfidence=Math.min(0.86,0.74+Math.min(body.length,3)*0.03+(carriesCurrency?0.04:0)+(vector?0.06:0));
        processTable({page,rows,index:-1,endIndex:rows.length,columns:continuation,confidence:continuationConfidence,vector,output:byRef,skipped:skippedRows,excluded:excludedRows});
      }
    }
  }
  const methods=[...new Set([...byRef.values()].map(candidate=>candidate.method))];
  const totals=printedTotals(allRows,profile,positional,carriedColumns);
  const firstCandidate=[...byRef.values()].map(candidate=>candidate.source)
    .sort((a,b)=>(Number(a.page)||1)-(Number(b.page)||1)||(Number(a.row)||1)-(Number(b.row)||1))[0]||null;
  /* Los números con centavos del encabezado: el recargo de la tarjeta Itaú
     no tiene fila y sólo se imprime ahí. La compuerta acepta una diferencia
     declarada sólo si su importe está en esta lista. */
  const headerNumbers=profile?.totals?.some(total=>total.difference)?scanHeaderNumbers(allRows,firstCandidate):[];
  const identity={id:profile?.id||'',flip:profile?.flip===true};
  Object.defineProperties(byRef,{
    method:{value:methods.join('+')||'vision-fallback',enumerable:true},
    methods:{value:methods,enumerable:true},
    totals:{value:totals,enumerable:true},
    header_numbers:{value:headerNumbers,enumerable:true},
    differences:{value:(profile?.totals||[]).flatMap(total=>total.difference?[{currency:String(total.difference.currency||'').toUpperCase(),reason:String(total.difference.reason||'')}]:[]),enumerable:true},
    profile:{value:identity,enumerable:true},
  });
  return byRef;
}

/**
 * Una diferencia declarada por el perfil, con el importe leído del propio
 * documento. El recargo en dólares de la tarjeta Itaú no tiene fila: sólo
 * aparece como número en el encabezado. Se busca un número con centavos que
 * no tenga símbolo de moneda al lado, que no esté en un renglón con fecha y
 * que se repita en el documento. Si no hay exactamente uno, no se declara
 * nada y el archivo queda abierto.
 */
function scanHeaderNumbers(allRows,firstCandidate){
  const bound=firstCandidate?{page:Number(firstCandidate.page)||1,row:Number(firstCandidate.row)||1}:{page:Infinity,row:Infinity};
  const numbers=new Set();
  for(const row of allRows){
    const page=Number(row.page)||1;
    if(page>bound.page||(page===bound.page&&rowNo(row)>=bound.row))continue;
    const boxes=textBoxes(row);
    if(boxes.some(box=>DATE_PART_RE.test(box.text)))continue;
    for(const [index,box] of boxes.entries()){
      if(!CENTS_RE.test(box.text))continue;
      const left=boxes[index-1],right=boxes[index+1];
      if(left&&/[$\u20ac\u00a3]/.test(left.text))continue;
      if(right&&/^%/.test(right.text))continue;
      const amount=parseNum(box.text);
      if(Number.isFinite(amount))numbers.add(Math.round(amount*100)/100);
    }
  }
  return [...numbers].sort((a,b)=>a-b);
}

/**
 * Los totales que el documento imprime, leídos de la misma geometría que las
 * filas. El total entra como dato: la compuerta compara la suma del motor
 * contra este número, nunca contra un cálculo del modelo.
 */
function printedTotals(allRows,profile,positional,carriedColumns){
  const declarations=(profile?.totals||[]).map(total=>total.label).filter(Boolean);
  if(!declarations.length)return [];
  const columns=[...(positional?.amounts||[]),...(carriedColumns?.amounts||[])]
    .filter(column=>['amount','debit','credit'].includes(column.role));
  if(!columns.length)return [];
  for(const row of allRows){
    if(!declarations.some(re=>re.test(lineText(row))))continue;
    const currencyCell=textBoxes(row).find(box=>isCurrencyCell(box.text));
    const rowCurrency=currencyCell?String(currencyCell.text).trim().toUpperCase():'';
    const totals=[];
    for(const box of textBoxes(row).filter(cell=>CENTS_RE.test(cell.text))){
      const center=cellCenter(box);
      let best=null,bestDistance=Infinity;
      for(const column of columns){
        const distance=Math.abs(center-cellCenter(column.box));
        if(distance<bestDistance){best=column;bestDistance=distance;}
      }
      if(!best||bestDistance>24)continue;
      const parsed=moneyOf(box.text);
      if(!Number.isFinite(parsed.amount))continue;
      const currency=best.currencyHint||rowCurrency||parsed.currency||'';
      if(!currency)continue;
      totals.push({currency,amount:parsed.amount,label:box.text,printed_row:rowNo(row)});
    }
    if(totals.length)return totals;
  }
  return [];
}

const PDFNI_TABLE_CONFIDENCE=0.90;
const PDFNI_ROW_CONFIDENCE=0.82;
const DATE_TEXT=/^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})$/;
const MONEY_TEXT=/^[\s(+-]*[$€£]?\s*\d[\d.,\s]*\)?$/;

function sourceComparable(value){
  return plainText(value, { compat:true }).replace(/\s+/g,'').trim();
}
function sourceContains(line,value){
  const needle=sourceComparable(value);
  return !!needle&&sourceComparable(line).includes(needle);
}
function pdfniSegments(cell){
  const segments=Array.isArray(cell?.segments)&&cell.segments.length?cell.segments.map(segment=>String(segment?.text||'').trim()).filter(Boolean):[String(cell?.text||'').trim()].filter(Boolean);
  return segments;
}
function validPdfniBox(box){
  return box&&[box.left,box.top,box.right,box.bottom].every(Number.isFinite)&&box.right>=box.left;
}
function mappedPdfniLine(row,pageLines,cursor,descriptionIndex){
  const cells=row.cells||[],dateIndex=cells.findIndex(cell=>DATE_TEXT.test(String(cell?.text||'').trim()));
  if(dateIndex>=0){
    const date=String(cells[dateIndex]?.text||'').trim();
    const amounts=cells.filter((cell,index)=>index!==dateIndex&&MONEY_TEXT.test(String(cell?.text||'').trim()));
    if(!amounts.length)return null;
    const descriptionSegments=descriptionIndex>=0?pdfniSegments(cells[descriptionIndex]):[];
    const candidates=pageLines.map((line,index)=>({line,index})).filter(({line,index})=>
      index>cursor&&sourceContains(line.text,date)&&amounts.some(cell=>sourceContains(line.text,cell.text))&&
      (!descriptionSegments.length||sourceContains(line.text,descriptionSegments[0]))
    );
    if(!candidates.length)return null;
    candidates.sort((a,b)=>{
      const score=entry=>amounts.filter(cell=>sourceContains(entry.line.text,cell.text)).length+(descriptionSegments.length&&sourceContains(entry.line.text,descriptionSegments[0])?1:0);
      return score(b)-score(a)||a.index-b.index;
    });
    const best=candidates[0];
    for(const segment of cells.flatMap(pdfniSegments)){
      if(sourceContains(best.line.text,segment))continue;
      const nearby=pageLines.slice(best.index+1,best.index+4).find(line=>sourceContains(line.text,segment));
      if(!nearby)return null;
    }
    return best;
  }
  const expected=cells.flatMap(pdfniSegments);
  if(!expected.length)return null;
  const candidates=pageLines.map((line,index)=>({line,index})).filter(({line,index})=>index>cursor&&expected.every(value=>sourceContains(line.text,value)));
  return candidates[0]||null;
}
function columnsGeometry(table){
  const count=Math.max(0,...(table.rows||[]).map(row=>row.cells?.length||0));
  return Array.from({length:count},(_,column)=>{
    const boxes=(table.rows||[]).map(row=>row.cells?.[column]?.bbox).filter(validPdfniBox);
    return {x:median(boxes.map(box=>box.left)),w:median(boxes.map(box=>box.right-box.left))};
  });
}
function candidateMap(values){
  const map=new Map(values);
  const methods=[...new Set([...map.values()].map(candidate=>candidate.method))];
  Object.defineProperties(map,{method:{value:methods.join('+')||'vision-fallback',enumerable:true},methods:{value:methods,enumerable:true}});
  return map;
}
function sameCandidateValues(a,b){
  return a.date===b.date&&normalized(a.description)===normalized(b.description)&&a.amount===b.amount&&a.currency===b.currency;
}

/**
 * Use pdfni's high-confidence table geometry only when each displayed cell
 * can be found in the corresponding PDF.js page text. PDF.js remains the
 * source of accepted values and stable `page:row:occurrence` references.
 */
export function pdfCandidatesWithPdfni(source,pdfniDocument=source?.pdfniTables){
  const fallback=pdfCandidates(source);
  if(!pdfniDocument||!Array.isArray(pdfniDocument.pages)||!pdfniDocument.pages.length)return fallback;
  const originalLines=source.lines||[];
  const geometryLines=new Map(originalLines.map(line=>[line.id,{...line,cells:(line.cells||[]).map(cell=>({...cell}))}]));
  const movementRows=new Map(),coveredContinuationRows=new Set();
  for(const page of pdfniDocument.pages){
    const pageNumber=(Number(page.pageIndex)||0)+1;
    const pageLines=originalLines.filter(line=>Number(line.page||1)===pageNumber).slice().sort((a,b)=>rowNo(a)-rowNo(b));
    if(!pageLines.length)continue;
    for(const table of page.tables||[]){
      if(Number(table.confidence)<PDFNI_TABLE_CONFIDENCE||!Array.isArray(table.rows)||!table.rows.length)continue;
      const headers=table.rows.find(row=>{
        const roles=(row.cells||[]).map(cell=>roleOf(cell.text));
        return roles.includes('date')&&roles.includes('description')&&roles.some(role=>['amount','debit','credit'].includes(role));
      });
      if(!headers)continue;
      const descriptionIndex=headers.cells.findIndex(cell=>roleOf(cell.text)==='description');
      const geometry=columnsGeometry(table);
      if(table.rows.some(row=>(row.cells||[]).some(cell=>String(cell?.text||'').trim()&&!validPdfniBox(cell.bbox))))continue;
      let cursor=-1;
      for(const row of table.rows){
        const mapped=mappedPdfniLine(row,pageLines,cursor,descriptionIndex);
        if(!mapped)continue;
        cursor=mapped.index;
        const target=geometryLines.get(mapped.line.id);
        if(!target)continue;
        target.cells=(row.cells||[]).map((cell,column)=>{
          const box=validPdfniBox(cell.bbox)?cell.bbox:geometry[column];
          return {text:String(cell?.text||''),x:Number(box?.left)||0,w:Math.max(0,(Number(box?.right)||0)-(Number(box?.left)||0))};
        });
        const dateIndex=(row.cells||[]).findIndex(cell=>DATE_TEXT.test(String(cell?.text||'').trim()));
        const amountCells=(row.cells||[]).filter((cell,index)=>index!==dateIndex&&MONEY_TEXT.test(String(cell?.text||'').trim()));
        if(dateIndex<0||!amountCells.length)continue;
        const key=`${pageNumber}:${rowNo(mapped.line)}`;
        movementRows.set(key,{confidence:Number(table.confidence),method:String(table.method||'unknown')});
        const descriptionSegments=descriptionIndex>=0?pdfniSegments(row.cells[descriptionIndex]):[];
        for(const segment of descriptionSegments.slice(1)){
          const continuation=pageLines.slice(mapped.index+1,mapped.index+4).find(line=>sourceContains(line.text,segment)&&!DATE_TEXT.test(String(line.text||'').trim()));
          if(continuation)coveredContinuationRows.add(continuation.id);
        }
      }
    }
  }
  if(!movementRows.size)return fallback;
  for(const lineId of coveredContinuationRows){
    const line=geometryLines.get(lineId);
    if(line){line.cells=[];line.pdfniContinuation=true;}
  }
  const assisted=pdfCandidates({...source,lines:[...geometryLines.values()]});
  const merged=new Map(fallback);
  let usedPdfni=false;
  for(const [key,candidate] of assisted){
    const sourceKey=`${candidate.source.page}:${candidate.source.row}`;
    const evidence=movementRows.get(sourceKey);
    if(!evidence||candidate.confidence<PDFNI_ROW_CONFIDENCE)continue;
    const prior=merged.get(key);
    if(prior&&!sameCandidateValues(prior,candidate))continue;
    const accepted=prior||candidate;
    merged.set(key,{
      ...accepted,
      ...(prior?.account?{account:prior.account}:{}),
      confidence:Math.min(Number(prior?.confidence)||candidate.confidence,candidate.confidence),
      method:prior?.method||`pdfni-confirmed+${candidate.method}`,
      source:{...accepted.source}
    });
    usedPdfni=true;
  }
  const result=usedPdfni?candidateMap(merged):fallback;
  /* La geometría confirmada por pdfni no cambia los totales ni el perfil:
     se copian para que la compuerta siga viendo lo mismo. */
  for(const key of ['totals','header_numbers','differences','profile']) if(!(key in result)) result[key]=fallback[key];
  return result;
}


