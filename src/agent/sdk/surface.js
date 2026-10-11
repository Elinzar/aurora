/* AGENT/SDK/SURFACE */

/* ================================================================
   LA SUPERFICIE — qué es la app, como lista
   ------------------------------------------------------------
   El agente veía sólo lo que el marcado declaraba a mano con
   `data-od-id`, y sólo lo que estaba dibujado en ese momento. Dos
   consecuencias, las dos reales:

   · Un control sin `data-od-id` no existía para el agente. El
     selector de período, el de moneda, las filas de Ajustes, el
     modelo, el clip de adjuntar: todos existen en pantalla y ninguno
     era señorable. Agregar uno pedía editar el marcado.
   · Un panel cerrado tampoco existía. Preguntar "¿dónde cargo el
     archivo?" desde otra vista no tenía respuesta, y la respuesta
     honesta es "detrás de este botón".

   Este módulo deriva el inventario del DOM en vez de declararlo:

     · lo que el producto ya declara (`data-od-id`), y
     · todo lo operable —botones, campos, enlaces, selectores,
       lienzos, tablas— dentro de cada superficie.

   Una región nueva queda visible para el agente el día que se
   construye. Y cada una sabe en qué pantalla vive, si está cerrada,
   y qué hay que abrir para llegar: eso es lo que convierte "no
   encontrado" en "está en la ingesta, la abro y te la señalo".
   ================================================================ */

/** Las superficies del producto: dónde puede vivir una región. */
const SURFACES = [
  /* La bienvenida no es direccionable: cuando está en pantalla todavía no hay
     agente a quien preguntarle, y el camino para conectar la cuenta es
     Ajustes → ChatGPT. Dejarla en el catálogo sería ofrecer señalar una
     pantalla que no puede existir al mismo tiempo que el halo. */
  { id:'bienvenida', label:'La bienvenida', sel:'#splash', kind:'dialog', open:'#splash', agent:false },
  { id:'ingesta', label:'La ingesta', sel:'#intake', kind:'drawer', open:'#intake' },
  { id:'ajustes', label:'Los ajustes', sel:'#settings', kind:'dialog', open:'#settings' },
  { id:'agente', label:'El agente', sel:'#console', kind:'panel' },
  /* Un `<dialog>` abierto con showModal vive en la capa superior del motor,
     por encima del halo. Señalar un campo de adentro encendería un halo
     invisible detrás del diálogo, así que el agente no lo ofrece: el botón
     "Rango" que lo abre sí está en el catálogo, y desde ahí guía. */
  { id:'periodo', label:'El período personalizado', sel:'#period-dialog', kind:'dialog', open:'#period-dialog', agent:false },
  { id:'aviso', label:'El aviso', sel:'#toast', kind:'overlay',
    visible: () => document.getElementById('toast')?.dataset.on === 'true' },
  /* Las sugerencias del compositor no son un lugar: son la voz del agente
     escrita como botón, y su nombre repite el de la región de verdad — buscar
     "palanca" devolvía el botón en vez de la palanca. */
  { id:'sugerencias', label:'Las sugerencias del agente', sel:'#ask-sug', kind:'panel', agent:false },
  { id:'barra', label:'La barra de arriba', sel:'#topbar', kind:'bar' },
  { id:'rail', label:'El rail', sel:'.rail', kind:'nav' },
  { id:'recorrido', label:'El recorrido', sel:'#spotbar', kind:'overlay',
    /* La barra del recorrido existe mientras hay un recorrido. Fuera de eso no
       es un lugar: sus botones están en el DOM y no en la pantalla, y el
       agente tiene que poder decir "aparece cuando te guío" en vez de "no lo
       encontré". */
    visible: () => document.getElementById('spotbar')?.dataset.on === 'true' },
  { id:'pulso', label:'Pulso', sel:'#view-pulso', kind:'view' },
  { id:'orbita', label:'Órbita', sel:'#view-orbita', kind:'view' },
  { id:'registro', label:'Registro', sel:'#view-registro', kind:'view' }
];

/** Un elemento operable que no declara su propio nombre. */
const OPERABLE = 'button, a[href], input, select, textarea, [role="button"], [role="tab"], [tabindex]';

const ROLE_NAME = {
  button:'botón', input:'campo de texto', select:'desplegable', textarea:'campo de texto',
  a:'enlace', canvas:'gráfico', section:'sección', table:'tabla', h1:'título', h2:'título',
  nav:'navegación', aside:'panel', div:'panel', main:'panel'
};

/** Las claves de datos que ya identifican un control por su valor. */
const KEYS = ['data-cur', 'data-nav', 'data-v', 'data-set', 'data-sw', 'data-pin', 'data-model',
  'data-go', 'data-ask', 'data-intake', 'data-spot', 'data-tour', 'data-chat'];

const norm = value => String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);

/** El nombre que una persona lee en un control, en orden de certeza. */
function nameOf(el){
  const explicit = el.getAttribute('data-od-label') || el.getAttribute('aria-label') || el.getAttribute('title');
  if(explicit) return explicit.trim().slice(0, 140);
  const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
  if(text && text.length <= 80) return text;
  if(text) return text.slice(0, 80);
  const labelled = el.id ? document.querySelector('label[for="' + CSS.escape(el.id) + '"]') : null;
  if(labelled) return (labelled.textContent || '').trim().slice(0, 80);
  const placeholder = el.getAttribute('placeholder');
  return placeholder ? placeholder.trim().slice(0, 80) : '';
}

/** Si el elemento es andamiaje y no superficie: un input de archivo oculto
 *  no es algo que una persona vea ni toque —lo abre un botón—. */
function plumbing(el){
  if(el.matches('input[type="file"][hidden]')) return true;
  /* Un lienzo de efecto —el velo, el `fx`— no es una región: nadie lo mira
     como objeto. Se declara invisible a propósito. */
  if(el.tagName === 'CANVAS' && el.getAttribute('aria-hidden') === 'true') return true;
  return false;
}

/**
 * La superficie donde vive un elemento, con su etiqueta.
 *
 * Gana la coincidencia MÁS INTERNA, no la primera de la lista: las
 * superficies se anidan —las sugerencias viven dentro del agente, el agente
 * dentro de la ventana— y una región pertenece a la más chica que la contiene.
 * Depender del orden de esta lista era una trampa para el próximo que agregue
 * una superficie en el medio.
 */
function surfaceOf(el){
  let best = null, bestDepth = -1;
  for(const surface of SURFACES){
    const node = el.closest(surface.sel);
    if(!node) continue;
    const depth = depthOf(node);
    if(depth > bestDepth){ best = surface; bestDepth = depth; }
  }
  return best;
}

function depthOf(node){
  let depth = 0, walk = node;
  while(walk && walk !== document.body){ depth++; walk = walk.parentElement; }
  return depth;
}

/** Si la superficie está cerrada: un cajón guardado no es parte de la app. */
function closedSurface(surface){
  if(!surface?.open) return false;
  const node = document.querySelector(surface.open);
  if(!node) return false;
  if(node.tagName === 'DIALOG') return !node.open;
  return node.getAttribute('data-open') === 'false';
}

/**
 * El identificador de un elemento: el suyo, o uno derivado de dónde está.
 *
 * Un id derivado tiene que poder recalcularse igual en dos momentos distintos,
 * porque el agente lo recibe al buscar y lo devuelve al señalar. Por eso sale
 * de hechos estables del marcado —el dueño, el grupo, una clave de datos, el
 * nombre— y no del orden en que apareció.
 *
 * El grupo importa tanto como la clave: en Ajustes hay cinco controles con
 * `data-v="auto"`, uno por fila, y sin el `data-set` de su fila los cinco
 * pedían el mismo id — el catálogo guardaba uno y perdía cuatro.
 */
function idOf(el){
  if(el.id) return el.id;
  const owner = el.closest('[data-od-id]');
  const ownerId = owner?.getAttribute('data-od-id') || owner?.id || 'app';
  const group = el.closest('[data-set], [data-group]');
  const groupKey = group ? norm(group.getAttribute('data-set') || group.getAttribute('data-group') || '') : '';
  const prefix = ownerId + ':' + (groupKey ? groupKey + '-' : '');
  for(const key of KEYS){
    if(el.hasAttribute(key)){
      const value = norm(el.getAttribute(key) || 'si');
      if(value) return prefix + value;
    }
  }
  const name = norm(nameOf(el));
  if(name) return prefix + name;
  const tag = el.tagName.toLowerCase();
  const siblings = Array.from(document.querySelectorAll(OPERABLE)).filter(node => node.tagName === el.tagName && !node.id);
  return prefix + tag + '-' + (siblings.indexOf(el) + 1);
}

/**
 * ¿Está oculto por la app, y no por la superficie cerrada?
 *
 * Se recorre la cadena hasta la raíz de la superficie: si el que esconde es un
 * ancestro de adentro —un panel que espera datos, un detalle que se abre al
 * tocar una fila— abrir la superficie no alcanza. Si el que esconde es la
 * raíz, es una vista inactiva, y viajar sí alcanza.
 */
function hiddenInside(el, surface){
  const root = surface ? document.querySelector(surface.sel) : null;
  let node = el;
  while(node && node !== root && node !== document.body){
    if(node.hasAttribute && node.hasAttribute('hidden')) return true;
    if(getComputedStyle(node).display === 'none') return true;
    node = node.parentElement;
  }
  return false;
}

/** El estado de un elemento, sin mover nada. */
function stateOf(el, surface){
  const closed = closedSurface(surface);
  /* Una superficie que sólo existe a ratos —la barra del recorrido, el aviso—
     hace condicionales a sus regiones: aparecen cuando la app las muestra. */
  if(surface?.visible && !surface.visible()) return 'conditional';
  const rect = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  const box = { w: Math.round(rect.width), h: Math.round(rect.height) };
  const drawn = box.w >= 2 && box.h >= 2 && style.display !== 'none' && style.visibility !== 'hidden' && !el.hasAttribute('hidden');
  if(!drawn){
    /* Se distingue de qué depende que no se dibuje, porque son dos respuestas
       distintas para el agente. Si lo esconde algo de adentro de la
       superficie —un panel que espera datos, un detalle que aparece al tocar
       una fila— no hay viaje que lo traiga: es condicional. Si lo que está
       cerrado es la superficie, o la vista, se llega abriendo o viajando. */
    if(hiddenInside(el, surface)) return 'conditional';
    if(closed) return 'closed';
    return 'offview';
  }
  /* El cajón cerrado se corre fuera de la pantalla con una transformación: sus
     controles conservan caja, y llamarlos "fuera de la vista" haría que el
     agente creyera que basta con desplazar. Están detrás de una puerta. */
  if(closed) return 'closed';
  const inView = rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth;
  return inView ? 'visible' : 'offscreen';
}

/**
 * Qué hay que hacer para llegar. Devuelve acciones, no texto: quien las
 * ejecuta es `reveal`, y quien las explica es el agente.
 */
function gatesOf(el, surface){
  const gates = [];
  if(!surface) return gates;
  if(surface.kind === 'view'){
    const active = document.querySelector('.view[data-active="true"]');
    const here = active && active.id ? active.id.replace('view-', '') : '';
    if(surface.id !== here) gates.push({ kind:'view', surface:surface.id, label:surface.label });
  }
  if(closedSurface(surface)) gates.push({ kind:surface.kind, surface:surface.id, label:surface.label });
  const rect = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  const drawn = rect.width >= 2 && rect.height >= 2 && style.display !== 'none' && !el.hasAttribute('hidden');
  if(drawn && (rect.top < 0 || rect.bottom > innerHeight)) gates.push({ kind:'scroll', surface:surface.id, label:'desplazar' });
  return gates;
}

/** Una entrada por región direccionable. */
function entryOf(el, source){
  const surface = surfaceOf(el);
  const tag = el.tagName.toLowerCase();
  const box = el.getBoundingClientRect();
  const entry = {
    id: idOf(el),
    el,
    label: nameOf(el),
    role: ROLE_NAME[tag] || tag,
    tag,
    surface: surface?.id || null,
    surfaceLabel: surface?.label || 'la ventana',
    source,
    interactive: el.matches(OPERABLE) || el.hasAttribute('tabindex'),
    state: stateOf(el, surface),
    box: { w: Math.round(box.width), h: Math.round(box.height) }
  };
  entry.gate = gatesOf(el, surface);
  return entry;
}

/**
 * Todo lo direccionable de la app, en toda pantalla.
 *
 * @param {{includeClosed?: boolean}} [options]
 */
function catalogue(options){
  const out = [];
  const seen = new Set();
  const push = (el, source) => {
    if(plumbing(el)) return;
    const surface = surfaceOf(el);
    if(surface && surface.agent === false) return;
    const entry = entryOf(el, source);
    if(seen.has(entry.id)) return;
    seen.add(entry.id);
    out.push(entry);
  };
  document.querySelectorAll('[data-od-id]').forEach(el => push(el, 'declared'));
  document.querySelectorAll(OPERABLE).forEach(el => push(el, 'structural'));
  /* Los lienzos y las tablas no se operan y son, casi siempre, lo que la
     persona quiere que le señalen. Se suman sólo si no están ya adentro de
     una región declarada: si no, cada gráfico aparecería dos veces. */
  document.querySelectorAll('canvas[id], table[id]').forEach(el => {
    if(el.closest('[data-od-id]')) return;
    push(el, 'structural');
  });
  if(options?.includeClosed === false) return out.filter(entry => entry.state !== 'closed');
  return out;
}

/** La entrada con ese id, o null. */
function find(id){
  return catalogue().find(entry => entry.id === id) || null;
}

/** El elemento con ese id, o null. */
function elementOf(id){
  return document.getElementById(id) || find(id)?.el || null;
}

/**
 * Las puertas de un id, esté o no en el catálogo.
 *
 * El catálogo lista lo que el producto declara y lo que se puede operar. Un
 * elemento que sólo tiene nombre —el readout del extracto, una lista
 * dibujada— no está en esa lista y igual sabe en qué superficie vive: se le
 * pregunta al DOM. Sin esto, señalar algo del cajón cerrado encendía un halo
 * que nunca llegaba.
 */
function gatesFor(id){
  const entry = find(id);
  if(entry) return entry.gate;
  const el = elementOf(id);
  if(!el) return [];
  const surface = surfaceOf(el);
  return surface ? gatesOf(el, surface) : [];
}

/**
 * Lleva la pantalla hasta la región: abre lo que esté cerrado, viaja a la
 * vista, y la desplaza. Devuelve el elemento listo para encerrar.
 *
 * Cada paso espera un fotograma: abrir un cajón y medir en la misma tarea da
 * una caja de cero, que es como el halo "no encontraba" un objetivo que sí
 * existía.
 */
async function reveal(id){
  if(!elementOf(id)) return { ok:false, reason:'not-found', id };
  const gates = gatesFor(id).slice();
  for(const gate of gates){
    if(gate.kind === 'view') await openView(gate.surface);
    else if(gate.kind === 'drawer' || gate.kind === 'dialog') await openSurface(gate.surface);
    await frame();
  }
  const el = elementOf(id);
  if(!el) return { ok:false, reason:'not-found', id };
  const rect = el.getBoundingClientRect();
  if(rect.width >= 2 && (rect.top < 60 || rect.bottom > innerHeight - 8)){
    const main = document.getElementById('main');
    if(main && main.contains(el)) main.scrollBy({ top: rect.top - 60 - 16, behavior:'auto' });
    else el.scrollIntoView({ block:'center' });
    await frame();
  }
  const after = find(id);
  return { ok:true, id, element:el, gates, state:after?.state || 'visible', box:after?.box || null };
}

/** Viajar a una vista sin animación: el halo tiene que llegar, no pasearse. */
async function openView(view){
  const nav = await import('../../app/nav.js');
  nav.go(view, { silent:true });
}

/**
 * Abrir la superficie que contiene al objetivo, y cerrar la que la tapaba.
 *
 * Señalar algo que está detrás de un velo es señalar nada: si se abre la
 * ingesta, los ajustes se cierran, y al revés.
 */
async function openSurface(id){
  const [intake, settings] = await Promise.all([import('../../app/intake.js'), import('../../app/settings.js')]);
  if(id === 'ingesta'){
    if(settings.isOpen()) settings.close();
    intake.openIntake();
  } else if(id === 'ajustes'){
    if(intake.intakeOpen) intake.closeIntake();
    settings.open();
  } else if(id === 'periodo'){
    /* Se abre por el mismo botón que lo abre para una persona: el diálogo
       precarga las fechas y limpia el error ahí, y una segunda copia de esa
       preparación sería una segunda verdad. */
    if(settings.isOpen()) settings.close();
    if(intake.intakeOpen) intake.closeIntake();
    /** @type {HTMLElement|null} */ (document.getElementById('btn-period-custom'))?.click();
  }
}

function frame(){
  return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

export { catalogue, elementOf, find, gatesFor, gatesOf, idOf, nameOf, openSurface, openView, reveal, stateOf, surfaceOf, SURFACES };
