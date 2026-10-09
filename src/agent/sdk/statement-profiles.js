/* Perfiles de extractos, como datos.
   ------------------------------------------------------------
   Un perfil nombra las columnas de un diseño conocido y los totales que ese
   diseño imprime. No decide qué es verdad: propone una lectura, y la
   conciliación contra el total impreso la prueba. Una columna mal elegida no
   puede reproducir el total, así que el error se ve antes de escribir.

   Tres hechos medidos en los documentos reales justifican los perfiles:

   · La tarjeta Itaú imprime tres columnas de importe y ninguna cabecera de
     tabla en la capa de texto. Las columnas se reconocen por el borde derecho
     de sus números: 415 (importe origen), 474 (pesos), 533 (dólares).
   · El estado BROU imprime cabecera (`Fecha Descripción … Débito Crédito`) y
     no imprime totales de débitos ni de créditos. Su control es la cobertura.
   · El estado Itaú imprime `SALDO CONTADO` con los dos totales, y un recargo
     en dólares sin fila propia en el encabezado. */

/** Etiquetas de columna que un diseño imprime con un nombre propio. */
const LABELS = [
  { re:/^(?:importe|monto|amount|valor)\s*(?:origen|original|foreign|extranjero)$/i, role:'amount', original:true },
  { re:/^(?:importe|monto|amount|valor)\s*(?:u\$?s|us\$|usd|d[oó]lares?)$/i, role:'amount', currency:'USD' },
  { re:/^(?:importe|monto|amount|valor)\s*\$$/, role:'amount' },
  { re:/^(?:importe|monto|amount|valor)(?:\s+(?:uyu|ars|brl|eur))$/, role:'amount' },
  { re:/^(?:total|subtotal|saldo)\b/i, role:'summary' },
  { re:/^(?:cuota|cuotas|plan)$/i, role:'quota' }
];

/** Rol de una etiqueta de columna, o cadena vacía si no la reconozco. */
export function labelRole(text){
  const label=String(text||'').replace(/\s+/g,' ').trim();
  if(!label)return null;
  for(const entry of LABELS) if(entry.re.test(label)) return {role:entry.role,currency:entry.currency||'',original:entry.original===true};
  return null;
}

/* Perfiles. `match.all` debe aparecer completo en el texto del documento. */
const PROFILES = [
  {
    id:'itau-uy-visa',
    name:'Itaú Visa Uruguay',
    match:{ all:[/saldo contado/i], any:[/reduc\.?\s*iva/i,/itau/i] },
    /* Sin cabecera de tabla. Las tres columnas de importe se reconocen por el
       borde derecho de los números con centavos, de izquierda a derecha. */
    positional:{
      amounts:[
        { role:'original' },
        { role:'account', currency:'UYU' },
        { role:'usd', currency:'USD' }
      ]
    },
    dateStyle:'spaced',
    /* La tarjeta se imprime como `*0285232*` en el encabezado: ese número es
       la cuenta de la fila, y sin él la fila no tiene cuenta legible. */
    account:/(?<=\*)\d{6,}(?=\*)/,
    /* El documento imprime un consumo como importe positivo. En el libro un
       consumo es un egreso, así que el signo se invierte en las filas y en
       el total impreso, y la comparación queda en el mismo marco. */
    flip:true,
    /* El saldo anterior y su pago cancelan el mismo importe. Ninguno de los
       dos es gasto de este período, y omitir uno solo rompería el total.
       Las cuatro líneas «REDUC. IVA LEY 17934» sí son movimientos: la suma de
       las 53 filas con ellas dentro da el saldo contado impreso. */
    exclude:[/^saldo del estado de cuenta anterior$/i,/^pagos$/i],
    /* El renglón impreso que detalla la reducción de IVA trae un importe en su
       propia línea y no es un movimiento. Las cuatro filas «REDUC. IVA LEY
       17934» sí son movimientos: el saldo contado impreso las incluye. */
    excludeLine:[/reducci[oó]n de iva/i],
    /* El seguro de vida se imprime sin fecha. Toma la fecha de la fila
       anterior y la nota lo dice. */
    undated:'previous-row',
    totals:[{
      label:/saldo contado/i,
      currencies:['UYU','USD'],
      difference:{
        currency:'USD',
        reason:'Recargo por consumos en el exterior (IVA inc.), impreso en el encabezado',
        fromHeaderNumber:true
      }
    }]
  },
  {
    id:'brou-uy-account',
    name:'BROU cuenta corriente Uruguay',
    match:{ all:[/saldo disponible/i,/cuenta/i], any:[/brou/i,/rep[uú]blica oriental/i] },
    /* La cuenta está en pesos y el documento no imprime totales del período:
       el control es que toda fila con fecha e importe quede contada. */
    currency:'UYU',
    /* El encabezado imprime la cuenta como `CA 1183323-00001`. */
    account:/CA\s+\d{7}-\d{5}/,
    totals:[]
  },
  {
    id:'tabla-generica-con-total',
    name:'Tabla con encabezado y renglón de total',
    /* Cualquier tabla con fecha, detalle y un importe, y un renglón de total
       impreso. Va última: un perfil específico manda. */
    match:{ all:[/\bfecha\b/i,/\b(?:valor|importe|monto|amount)\b/i], any:[/\b(?:detalle|descripci[oó]n|concepto)\b/i] },
    totals:[{ label:/^(?:total|subtotal|monto total)\b/i }]
  }
];

/** Perfil que corresponde al texto del documento, o null. */
export function profileFor(text){
  const source=String(text||'');
  if(!source.trim())return null;
  for(const profile of PROFILES){
    const {all=[],any=[]}=profile.match||{};
    if(!all.every(re=>re.test(source)))continue;
    if(any.length&&!any.some(re=>re.test(source)))continue;
    return profile;
  }
  return null;
}

/** Todos los identificadores, para diagnóstico. */
export const PROFILE_IDS=PROFILES.map(profile=>profile.id);
