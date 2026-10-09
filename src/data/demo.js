import { push } from '../agent/places.js';
import { classify } from './taxonomy.js';
import { day0, roundMoney } from '../format.js';
import { mulberry } from '../util/dom.js';
/* DATA/DEMO */






/* ================================================================
   9 · DEMO EXTRACT — deterministic, clearly labelled as fiction
   ------------------------------------------------------------
   400 days · 7 accounts · 2 currencies · ~5.000 movements.
   It is generated, not measured — but nothing in it is arbitrary:
   the rhythm differs between a weekday and a Saturday, the bills
   land on fixed days of the month, income is irregular, the card
   spends abroad, and the southern summer bulges. Every panel in
   the app needs something honest to find in it, and a demo that
   cannot be argued with is a demo nobody learns from.
   ================================================================ */
function demoExtract(){
  const rnd = mulberry(20260214);
  const out = [];
  const DAYS = 400;

  /** @type {any[][]} */
  const UYU_ACCTS = [
    ['BROU · 4821', .27], ['Itaú · 9034', .23], ['Scotiabank · 2210', .17],
    ['Santander · 6678', .14], ['Cajaví · 3312', .12], ['COOP. AHORRO · 5508', .07]
  ];
  const USD_ACCT = 'CARD DOLLAR · 7712';
  const t0 = day0(new Date()); t0.setDate(t0.getDate() - (DAYS - 1));

  const push = (d, desc, amt, acct, cur) => out.push({
    date: day0(d), desc: desc, cat: classify(desc, amt), acct: acct, cur: cur, amt: roundMoney(amt,0)
  });
  const pick = a => a[Math.floor(rnd() * a.length)];
  const jit = (lo, hi) => lo + rnd() * (hi - lo);
  const odds = p => rnd() < p;
  const accU = () => {
    let r = rnd();
    for(const a of UYU_ACCTS){ r -= a[1]; if(r <= 0) return a[0]; }
    return UYU_ACCTS[0][0];
  };
  /* a number is a signed literal; a [lo,hi] pair is an outflow's magnitude */
  const amtOut = spec => Array.isArray(spec) ? -jit(spec[0], spec[1]) : spec;
  const amtIn  = spec => Array.isArray(spec) ? jit(spec[0], spec[1]) : spec;

  /* southern summer costs more; January costs less at home and more abroad */
  const SEASON = [1.14, 1.24, .93, 1.00, .96, 1.03, 1.09, 1.00, .99, 1.04, 1.15, 1.42];
  const VACATION = [1.9, 1.7, .7, .7, .7, .8, .9, .8, .8, .9, 1.1, 1.6];

  const SUPERM = ['IGA EXPRESS', 'SUPERMERCADO DEVOTO', 'TIENDA INGLESA', 'SUPERMERCADO TAUBRE',
    'DISCO DE MECACHIS', 'COTO SUPERMERCADO', 'CHANGIN EXPRESS', 'MAXICONSUMO', 'ALMACEN PEREIRA',
    'JUMBO CARRASCO', 'SUPER 24 TAQUERIA', 'PUNTA CARRETAS SUPERMERCADO'];
  const COMIDA = ['BAR EL PUNTO', 'RESTAURANTE LAS TERRAS', 'CAFE MONARCA', 'PIZZERIA NAPOLI',
    'PEDIDOSYA COMIDA', 'MCDONALDS CENTRO', 'PANADERIA LA ESPIGA', 'SUSHI DEL PUERTO',
    'BURGER TOWN URUGUAY', 'COMEDOR EL TUNNEL', 'BAR PARISO', 'LA CATEDRAL CAFE',
    'MOMO DELIVERY', 'RAPPI PEDIDO', 'WOK DEL SUR'];
  const LABRANZA = ['COLECTIVO 162 MVD', 'COLECTIVO 132 MVD', 'SUBE PASAJE', 'TAXI LIBRE CENTRO',
    'UBER TRIP', 'REMIS EL CHANGO', 'ESTACIONAMIENTO CORDOBA', 'PEAJE RUTA 5', 'ANCAP NAFTA'];
  const ABASTO = ['ANCAP SERVICIOS NAFTA', 'PETROBRAS COMBUSTIBLES', 'PUNTO ANCAP ESTACION',
    'SHELL ARGENTINA', 'AXION ENERGY'];
  const SALUD = ['FARMACIA SALUD', 'FARMACIA SANTA LUCA', 'LABORATORIO NORTE',
    'CONSULTA MEDICA PEDIATRICA', 'DENTISTA DR ALVAREZ', 'OSDE SERVICIOS MEDICOS',
    'CLINICA DENTAL SUR', 'ANALISIS LABORATORIO PUNTA', 'FARMACIA PORTUGUESA'];
  const HOGAR = ['ZARPA INDUMENTARIA', 'TECNOLAND ELECTRODOMESTICOS', 'MUEBLES EL ROBLE',
    'FERRETERIA SUR', 'BAZAR LA FERRETA', 'AMAZON.COM*COMPRA', 'PARRAFERNALIA EL TORNIL',
    'SEGURO VIVIENDA HOGAR SUR'];
  const OCIO = ['CINE ROXY', 'TEATRO SOLIS', 'MUSEO DE ARTE DECORATIVO', 'CINE CITA',
    'CONCIERTO PALENQUE', 'PARQUE DE LA COSTA PASAJE', 'MONTEVIDEO CIRCO TEATRO'];
  const EDU = ['UDEMAR CURSO', 'ACADEMIA DE INGLES', 'FACULTAD DE DERECHO MATRICULA',
    'LIBRERIA EL PAIS', 'UDELAR INSCRIPCION', 'CENTRO DE IDIOMAS'];
  const VARIOS = ['DONACION CRUZ ROJA', 'PAPELERIA LA PLUMA', 'MANTENIMIENTO AUTO',
    'KIOSCO 24 HORAS', 'ESTUDIO FOTOGRAFICO CARAS'];
  const INGRESO_VAR = ['VENTA USADA GARAJE', 'DEVOLUCION TIENDA INGLESA', 'REEMBOLSO COMPRA ONLINE',
    'COBRO HONORARIOS', 'PREMIO CONCURSO LITERAL', 'REINTEGRO IMPUESTOS'];

  const CARD_TIENDAS = ['AMAZON.COM*COMPRA', 'ALIEXPRESS COMPRA', 'APPLE STORE', 'ETSY*ARTESANIA',
    'MERCADO LIBRE ENVIO', 'STEAM*VENTA JUEGOS', 'EBAY VENTA'];
  const CARD_COMIDA = ['RESTAURANTE IRISH PUB', 'CAFE SHOP MIAMI', 'MOCHI CAFE', 'SUSHI OMAKASE',
    'THE COFFEE BEAN CAFE', 'WAGAS CAFE', 'BURGER KING MIA'];
  const CARD_VIAJE = ['BOOKING.COM HOTEL', 'AIRBNB HM2XQ', 'HOTEL SOFITEL NUEVA YORK',
    'DELTA AIRLINES VUELO', 'AMERIJET VUELO MEX', 'AVISTAR CHECKIN', 'HERTZ RENT A CAR',
    'PARKLINE ESTACIONAMIENTO'];
  const CARD_SALUD = ['FARMACIA WALGREENS', 'CVS PHARMACY', 'GIMNASIO MIAMI', 'DENTAL SPA ORLANDO'];

  /* monthly bills — fixed day, stable amount, so the recurrence
     detector has something true to find instead of noise */
  /* Un sueldo neto de 2,36M es lo que gana un profesional con este tamaño de
     gastos. La banda está elegida para que el mes cierre apenas en rojo la
     mayoría de las veces: si el extracto sale siempre en verde no hay nada que
     descubrir, y si sale siempre en rojo es una familia que no cierra. */
  /** @type {any[][]} */
  const HABERES = [
    [ 4, 'BHU REMUNERACIONES', [2280000, 2440000], 0]
  ];
  /* Un segundo ingreso, mensual y con horario. El detector de recurrentes
     hasta ahora sólo tenía gastos con los que trabajar: sin un ingreso fijo
     al otro lado, la mitad de la casa —la que entra— no se podía leer. */
  /** @type {any[][]} */
  const HABERES_B = [
    [20, 'ESTUDIO AURORA HONORARIOS', [186000, 318000], 0]
  ];
  /** @type {any[][]} */
  const BILLS = [
    [ 2, 'ALQUILER INMOBILIARIA SUR', -420000, 0],
    [ 3, 'COMUNIDAD DE PROPIETARIOS TORRE DEL PARQUE', [96000, 99500], 0],
    [ 5, 'DGI RETENCION TRIBUTOS', -68000, 0],
    [ 7, 'FONASA APORTE SALUD', -214000, 0],
    [ 8, 'GIMNASIO CROSSFIT URUGUAY', -24900, 0],
    [10, 'ANTEL FIBRA OPTICA', -38900, 0],
    [11, 'MOVISTAR CELULAR', -22500, 0],
    [12, 'UTE ENERGIA LUZ', [14000, 31000], 0],
    [20, 'ANCAP SERVICIOS GAS', [28000, 52000], 0],
    [22, 'OIMEA AGUAS MONTEVIDEO', [9500, 14000], 0],
    [25, 'UDELAR CUOTA MENSUAL', -180000, 0],
    [25, 'SANDU LOTERIA', -6000, 0],
    [28, 'FARMACIA CONTRATADA MEDICA URUGUYA', -12500, 110],
    [ 1, 'SEGURO VIVIENDA HOGAR SUR', [4200, 5100], 190],
    [ 6, 'ANTEL TELEFONO FIJO', -1450, 240],
    [16, 'CLUB DE NATACION OLIMPO', -6800, 300]
  ];
  /** @type {any[][]} */
  const USD_SUBS = [
    [14, 'SPOTIFY ABONO', -11.99, 0],
    [15, 'NETFLIX.COM', -15.49, 0],
    [16, 'APPLE ICLOUD STORAGE', -3.90, 0],
    [23, 'APPLE.COM/BILL', -14.99, 60],
    [27, 'ADOBE CREATIVE CLOUD', -22.99, 150],
    [15, 'NOTION PLUS', -10.00, 250],
    [ 9, 'AWS AMAZON WEB SERVICES', -34.20, 200],
    [19, 'GITHUB INC SUBSCRIPTION', -21.00, 200],
    [ 2, 'OPENAI API CREDITOS', [12, 46], 290]
  ];

  for(let off = 0; off < DAYS; off++){
    const d = new Date(t0); d.setDate(d.getDate() + off);
    const dom = d.getDate(), dow = d.getDay(), mon = d.getMonth();
    const fin = dow === 0 || dow === 6;
    const s = SEASON[mon], v = VACATION[mon];

    /* ---- bills ---- */
    BILLS.forEach(b => {
      if(b[0] === dom && off >= b[3]) push(d, b[1], amtOut(b[2]), accU(), 'UYU');
    });
    USD_SUBS.forEach(b => {
      if(b[0] === dom && off >= b[3]) push(d, b[1], amtOut(b[2]), USD_ACCT, 'USD');
    });
    HABERES.forEach(b => {
      if(b[0] === dom && off >= b[3]) push(d, b[1], amtIn(b[2]), UYU_ACCTS[0][0], 'UYU');
    });
    HABERES_B.forEach(b => {
      if(b[0] === dom && off >= b[3] && odds(.86))
        push(d, b[1], amtIn(b[2]), UYU_ACCTS[1][0], 'UYU');
    });

    /* ---- income: regular once, irregular the rest ---- */
    /* Aguinaldo: en Uruguay es un sueldo, no un extra. Con un sueldo de 2,7M
       y un aguinaldo de 1,86M el extracto afirma algo que no ocurrió. */
    if(mon === 11 && dom === 20) push(d, 'BHU AGUINALDO', amtIn(HABERES[0][2]), UYU_ACCTS[0][0], 'UYU');
    if(mon === 6 && dom === 15) push(d, 'BHU AGUINALDO MEDIO ANIO', amtIn(HABERES[0][2]), UYU_ACCTS[0][0], 'UYU');
    if(dom === 18 && odds(.82)){
      if(odds(.24)) push(d, 'FREELANCE FACTURACION 1', jit(60000, 340000), accU(), 'UYU');
      push(d, 'FREELANCE FACTURACION', jit(60000, 340000), accU(), 'UYU');
    }
    if(dom === 26 && odds(.82)) push(d, 'INTERESES BROU', jit(2200, 7400), UYU_ACCTS[0][0], 'UYU');
    if(odds(.018)) push(d, pick(INGRESO_VAR), jit(6000, 70000), accU(), 'UYU');
    if(odds(.16)) push(d, 'HONORARIOS USA', jit(180, 1150), USD_ACCT, 'USD');
    if(dom === 1) push(d, 'TRANSFERENCIA A CARD DOLLAR', -300, UYU_ACCTS[1][0], 'UYU');

    /* ---- daily life: groceries go up at the weekend, going out goes up everywhere ---- */
    if(odds(fin ? .92 : .60)) push(d, pick(SUPERM), amtOut([2500, 34000 * s]), accU(), 'UYU');
    if(odds(fin ? .74 : .34)) push(d, pick(SUPERM), amtOut([1200, 14000]), accU(), 'UYU');
    if(odds(fin ? .97 : .92)) push(d, pick(COMIDA), amtOut([1800, 12000 * s]), accU(), 'UYU');
    if(odds(fin ? .88 : .62)) push(d, pick(COMIDA), amtOut([1200, 7000]), accU(), 'UYU');
    if(odds(fin ? .62 : .34)) push(d, pick(COMIDA), amtOut([700, 3600]), accU(), 'UYU');
    if(odds(fin ? .40 : .22)) push(d, pick(COMIDA), amtOut([450, 1800]), accU(), 'UYU');
    for(let k = 0; k < 1 + (odds(.88) ? 1 : 0) + (odds(.58) ? 1 : 0); k++)
      push(d, pick(odds(.62) ? ABASTO : LABRANZA), amtOut([500, 3600]), accU(), 'UYU');

    /* ---- the rest, at human rates ---- */
    if(odds(.33)) push(d, pick(SALUD), amtOut([2000, 18000]), accU(), 'UYU');
    if(odds(.13 * s)) push(d, pick(HOGAR), amtOut([3000, 30000]), accU(), 'UYU');
    if(odds(.11 * s)) push(d, pick(OCIO), amtOut([4000, 45000]), accU(), 'UYU');
    if(odds(.10 * s)) push(d, pick(EDU), amtOut([5000, 30000]), accU(), 'UYU');
    if(odds(.20)) push(d, 'CAJERO AUTOMATICO', amtOut([4000, 18000]), accU(), 'UYU');
    if(odds(.11)) push(d, pick(VARIOS), amtOut([1500, 12000]), accU(), 'UYU');

    /* ---- the card abroad: winter is a Miami season ---- */
    if(odds(.70)) push(d, pick(CARD_TIENDAS), amtOut([9, 118]), USD_ACCT, 'USD');
    if(odds(.38)) push(d, pick(CARD_COMIDA), amtOut([11, 72]), USD_ACCT, 'USD');
    if(odds(.13 * v)) push(d, pick(CARD_VIAJE), amtOut([55, 520]), USD_ACCT, 'USD');
    if(odds(.11)) push(d, pick(CARD_SALUD), amtOut([16, 165]), USD_ACCT, 'USD');
    if(odds(.13)) push(d, 'DHL ENVIO INTERNACIONAL', amtOut([14, 66]), USD_ACCT, 'USD');
  }
  return out;
}
export { demoExtract };
