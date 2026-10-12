import { layoutMessage } from './message-layout.js';
import { P, chatName } from '../app/prefs.js';
import { TX } from '../data/state.js';
import { esc, set } from '../dom/writer.js';
import { buildGuide, markShown } from './guide-block.js';
import { CURNAME, money, norm } from '../format.js';
import { Spot } from '../spot/spot.js';
import { $ } from '../util/dom.js';
import { AN } from '../views/pulso.js';
/* AGENT/PLACES */












/* ================================================================
   17 · AGENT — a registry, not a lookup table
   Every addressable region of the app declares itself once. The agent
   resolves a question against those declarations, against the live DOM,
   and against the rows themselves — so a region added tomorrow is
   pointable the day it is built, with no edit to this section.
   ================================================================ */
const VIEWS = ['pulso', 'orbita', 'registro'];
const VLAB  = { pulso:'Pulso', orbita:'Órbita', registro:'Registro' };
const logEl = $('#log');

function push(cls, t, inner){
  const w = document.createElement('div');
  w.className = 'msg ' + cls;
  const speaker = cls.includes('msg--a') ? 'Aurora' : cls.includes('msg--u') ? chatName() : t;
  w.setAttribute('aria-label', speaker);
  set(w, '<div class="msg__t">' + esc(speaker) + '</div><div class="msg__b">' + inner + '</div>');
  logEl.appendChild(w);
  layoutMessage(w);
  logEl.scrollTop = logEl.scrollHeight;
  return w;
}
function say(text, o){
  o = o || {};
  const guides = (o.targets && o.targets.length) || (o.steps && o.steps.length > 1);
  let acts = '';
  if(o.view && o.view !== TX.view) acts += '<button class="link" type="button" data-go="' + o.view + '">Ir a ' + VLAB[o.view] + ' ›</button>';
  if(o.ask) acts += '<button class="link" type="button" data-ask="' + esc(o.ask) + '">' + esc(o.ask) + '</button>';
  if(o.intake) acts += '<button class="link" type="button" data-intake="1">Abrir la ingesta ›</button>';
  if(o.settings) acts += '<button class="link" type="button" data-settings="1">Abrir ajustes ›</button>';
  const w = push('msg--a', 'Agente', text + (acts ? '<div class="msg__act">' + acts + '</div>' : ''));
  /** @type {any} */ (w)._o = o;
  /* El ofrecimiento de señalar es un botón del acento, no un enlace subrayado:
     es la acción principal de la respuesta y un enlace se lee como una nota al
     pie. Nace ofreciendo, y pasa a «Ver otra vez» recién cuando el halo se
     encendió de verdad — así un halo que no llegó a mostrarse no deja un botón
     que promete algo que no pasó. */
  if(guides){
    const guide = buildGuide({ tour: !!(o.steps && o.steps.length > 1) });
    if(o.targets && o.targets.length) guide.node.setAttribute('data-spot', '1');
    else guide.node.setAttribute('data-tour', o.tourId || '');
    const row = document.createElement('div');
    row.className = 'msg__act';
    row.appendChild(guide.node);
    /** @type {any} */ (w).__guide = guide;
    (/** @type {HTMLElement} */ (w.querySelector('.msg__b'))).appendChild(row);
    /* El camino determinista enciende el halo enseguida: cada llamador hace
       Spot.start justo después de hablar. La etiqueta se actualiza cuando el
       halo está vivo de verdad, no cuando alguien lo pidió — así un halo que
       no encontró el elemento deja el botón ofreciendo. */
    setTimeout(() => { if(Spot.live) markShown(guide.node); }, 90);
  }
  /* La preferencia "señalar sin pedirlo". Se agenda para el siguiente turno:
     casi todas las respuestas del agente ya llaman a Spot.start() apenas
     terminan de hablar, y como eso es síncrono, ganar la carrera evita
     reencuadrar dos veces lo mismo. Lo que atrapa este hook son los
     mensajes que la app habla sola —el arranque, un archivo nuevo— que
     antes nadie señalaba. */
  if(P.autoPoint && ((o.targets && o.targets.length) || (o.steps && o.steps.length))){
    setTimeout(() => {
      if(Spot.live) return;
      if(o.steps && o.steps.length){ Spot.start({ steps: o.steps, tourId: o.tourId }); return; }
      Spot.start({ targets: o.targets, alt: o.alt, label: o.label, note: o.note, view: o.view });
    }, 50);
  }
  return w;
}

/* ---------------------------------------------------------------
   17.1 · declarations — one line per place in the product
   `note` may be a function: the agent speaks with the numbers it has
   at that moment, never with a frozen sentence.
   --------------------------------------------------------------- */
const PLACES = [];
function place(spec){
  const p = Object.assign({ id:'', label:'', view:null, targets:[], alt:[], keys:'', note:'', alias:'', intake:false }, spec);
  p._keys = norm(p.keys + ' ' + p.id.replace(/-/g, ' ') + ' ' + p.label + ' ' + p.alias);
  PLACES.push(p);
  return p;
}
const N = p => (typeof p.note === 'function' ? p.note(AN) : (p.note || ''));

/* Ajustes: el botón tiene que ser señalable como cualquier otra región,
   aunque vive fuera de la columna de lectura y no pertenezca a ninguna
   vista. El registro no conoce las pantallas: conoce lo que la app
   declara, y la app declara la rueda. */
place({ id:'ajustes', label:'Los ajustes', view:null, targets:['btn-settings'], settings:true,
  keys:'ajustes configuracion preferencias opciones Personalizar apariencia tema acento densidad modo oscuro claro jade cobalto oro',
  note: 'Desde acá cambiás el tema, el acento y la densidad, y decidís si el agente te señala solo. Todo se guarda en este dispositivo y nada se sube a ningún servidor.' });

place({ id:'veredicto', label:'El veredicto', view:'pulso', targets:['answer-head'], alt:['pulso-verdict'],
  keys:'resultado resumen balance veredicto como voy figura numero total del mes cerrado verde rojo respuesta',
  note: an => 'El número grande es tu resultado neto de <b>' + an.days + ' días</b> en ' + (CURNAME[an.cur] || an.cur) + ': lo que entró menos lo que salió. La frase de abajo lo dice en palabras, con el color con que cerrás.' });
place({ id:'palanca', label:'La palanca', view:'pulso', targets:['pulso-lever'],
  keys:'palanca lever equilibrio levy equilibrio reducir ahorro cerrar en verde corte',
  note: an => 'Tu equilibrio diario es <b>' + money(an.eq, an.cur) + '</b>. Arrastrá la palanca y mirá cómo el resultado del período se mueve en tiempo real.' });
place({ id:'flujo', label:'El flujo diario', view:'pulso', targets:['pulso-stage'],
  keys:'flujo ritmo diario grafico barras chart tendencia media movil semana dia.entries salidas saldo acumulado balance ingresos',
  note: () => 'Arriba, <b>tu saldo acumulado</b>: sube el día que entra la plata y baja todos los días que gastás. La línea del medio es el cero — donde la cruza es donde el período se decide. Abajo, <b>cada día que gastaste</b>, en rojo los que quedaron por encima de tu media diaria.' });
place({ id:'reparto', label:'En qué se va', view:'pulso', targets:['pulso-drivers'],
  keys:'reparto categorias categoria.en.que.gasto.driver mayor gasto donde se me va peelor',
  note: () => 'Ordenado por monto del período. Cada fila se abre: te lleva al detalle de esa categoría dentro del registro.' });
place({ id:'concentracion', label:'Concentración', view:'pulso', targets:['pulso-rings','pulso-rings-facts'],
  keys:'concentracion anillos arcs donut caida uneven reparto parado80.where',
  note: () => 'Cada anillo es una categoría, de la mayor a la menor. Cuanto más chico el anillo, menos pesa. Pasá el mouse para ver la cifra; hacé clic para abrirla.' });
place({ id:'insights', label:'Lo que cambió', view:'pulso', targets:['pulso-insights'],
  keys:'insights cambios hallazgos claims teorias que cambio resumen',
  note: () => 'Cuatro afirmaciones sobre tu período, cada una con su causa y un botón para señalarla.' });
place({ id:'moneda', label:'Moneda', view:null, targets:['seg-cur'], alt:['topbar'],
  keys:'moneda dolar usd pesos uyu cotiz tipo de cambio currency',
  note: () => 'Tu extracto trae <b>' + TX.currencies.join(' y ') + '</b>. No los sumo nunca: el archivo no trae tipo de cambio.' });
place({ id:'periodo', label:'Período', view:null, targets:['seg-period'], alt:['topbar'],
  keys:'periodo dias 7 30 90 150 5 cinco meses cinco meses trimestre semana mes rango ventana',
  note: () => 'Siete días, treinta, el último trimestre o los <b>cinco meses</b> completos. Cambia la lectura entera, no sólo el gráfico.' });
place({ id:'nota', label:'La nota de honestidad', view:'pulso', targets:['pulso-note'],
  keys:'nota honestidad limitacion dos monedas fx sumas',
  note: () => 'Todo lo que esta pantalla no puede saber, dicho explícitamente en vez de escondido.' });
place({ id:'carga', label:'Dónde cargar el archivo', view:null, intake:true, targets:['umbral-drop'],
  /* Una vez que hay un extracto cargado, el drop de arrastre desaparece y lo
     que queda es el botón de reemplazarlo. Sin este alternate, la pregunta más
     natural —"señalamé dónde cargo el archivo"— sólo funcionaría antes de
     tener nada cargado, que es justo cuando menos la necesitás. */
  alt:['btn-replace', 'umbral-readout'],
  keys:'cargar archivo extracto subir importar entrada umbral demo demo.csv nuevo reemplazar extracto fuente',
  note: () => TX.loaded
    ? 'Ya tenés un extracto cargado. Este botón lo reemplaza por otro sin perder nada de lo que estás viendo.'
    : 'Arrastrá el archivo que baja tu banco: CSV, Excel, PDF o imagen. También podés cargar el de demostración: está generado con semilla fija y marcado como ficticio.' });
place({ id:'extracto', label:'Tu extracto', view:null, intake:true, targets:['umbral-readout'],
  keys:'extracto movimientos cuentas periodo cobertura metadata resumen del archivo',
  note: () => 'Lo que efectivamente se pudo leer del archivo: cuántos movimientos, cuántas cuentas, qué monedas y qué rango de fechas.' });
place({ id:'lectura', label:'Volver a la lectura', view:'pulso', targets:['answer-head'],
  keys:'abrir lectura entrar ver empezar continuar volver',
  note: () => 'Te lleva a Pulso, que es donde vive la lectura.' });
place({ id:'fuente', label:'El botón del extracto', view:null, targets:['btn-extracto'], intake:true,
  keys:'fuente boton extracto cabecera topbar archivo actual nombre',
  note: () => 'Arriba a la izquierda dice de dónde salen los números que estás viendo. Un clic y abrís la ingesta.' });
place({ id:'cargofijo', label:'La carga fija', view:'orbita', targets:['orbita-fixed'],
  keys:'carga fija suscripciones recurrente mensualidad cargo servicio netflix spotify adobe notion icloud fijos',
  note: an => an ? 'Lo que se va solo todos los meses, en <b>' + (CURNAME[an.cur] || an.cur) + '</b>. No baja solo salvo que vos lo bajes.' : 'Lo que se va solo todos los meses.' });
place({ id:'orbitatend', label:'La evolución de la carga fija', view:'orbita', targets:['orbita-trend'],
  keys:'tendencia evolucion seis meses historico curva crecimiento serie mensual',
  note: () => 'La carga fija mes a mes durante los meses que cubre tu extracto, con el valor de cada barra. Los meses anteriores a tu archivo no se dibujan: no tengo datos de ellos.' });
place({ id:'orbitlist', label:'La lista de cargos', view:'orbita', targets:['orbita-list'],
  keys:'lista cargos recurrentes todos los servicios proximo cobro mensualidad',
  note: () => 'Cada cargo con su próximo cobro. Un cargo nuevo en los últimos 60 días va marcado.' });
place({ id:'densidad', label:'La densidad', view:'registro', targets:['reg-density'],
  keys:'densidad histograma 90 dias brush rango acotar',
  note: () => 'Cada columna es un día de los últimos 90. Arrastrá sobre el gráfico para acotar el registro a ese rango.' });
place({ id:'filtros', label:'Los filtros', view:'registro', targets:['reg-filters'],
  keys:'filtros buscar buscador texto categoria cuenta filtrar',
  note: () => 'Busca por texto, y acota por categoría o por cuenta. Se combinan entre sí.' });
place({ id:'tabla', label:'El registro', view:'registro', targets:['reg-tbl'],
  keys:'tabla registro movimientos lista transacciones cada movimiento',
  note: () => 'Cada movimiento del extracto, ordenados por fecha. Clic en cualquiera y se abre el detalle de su categoría.' });
place({ id:'detalle', label:'El detalle', view:'registro', targets:['reg-drill'], alt:['reg-tbl'],
  keys:'detalle drill abrir categoria ampliar ver movimientos de',
  note: () => 'El detalle de una categoría se abre tocando cualquier fila de la tabla de abajo: te muestra los movimientos, las cuentas, el rango de fechas y el ticket promedio de ese grupo.' });
place({ id:'agente', label:'El agente', view:null, targets:['console'],
  keys:'agente yo mismo el bot chat pregunta escribime',
  note: () => 'Estoy acá. Preguntame por cualquier número de la pantalla y te lo señalo.' });

/* ---------------------------------------------------------------
   17.2 · resolution — three passes, most specific first
   --------------------------------------------------------------- */
export { N, PLACES, VIEWS, VLAB, logEl, place, push, say };
