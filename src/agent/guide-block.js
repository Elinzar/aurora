import { set } from '../dom/writer.js';

/* ================================================================
   EL BLOQUE DE GUÍA
   ------------------------------------------------------------
   Cuando el agente ofrece señalar algo, el mensaje ES el botón. Antes
   era un párrafo y, debajo, un enlace chico «Mostrar en pantalla ›»:
   dos cosas para leer, y el texto final del modelo aparecía otra vez
   como un mensaje aparte que decía lo mismo.

   Tres reglas, y las tres se miden en la suite:

   1 · Un solo mensaje por guía. El texto que el modelo escribe después
       de pedir la guía entra en el bloque si aporta algo, y se descarta
       si repite lo que el bloque ya dice. Nunca se agrega abajo.
   2 · El bloque aparece en todos los modos. Con la intervención en
       automático la guía arranca sola, y el bloque queda igual para
       volver a verla.
   3 · La etiqueta cambia con el estado. Antes de mostrarse dice qué
       hace; después de mostrarse dice «Ver otra vez», y el clic vuelve
       a correr la misma guía desde el primer paso.

   Este módulo no sabe dibujar el chat ni arrancar el halo: construye el
   botón y recuerda cuál es el bloque del turno. El estado vive acá y no
   en `places.js` para que `places.js` pueda usar el botón sin que el
   botón dependa de él.
   ================================================================ */

const IDLE = 'Mostrar en pantalla';
const TOUR = 'Iniciar recorrido';
const AGAIN = 'Ver otra vez';

/** @type {any} */
let current = null;

/** El bloque de guía del turno en curso, si hay uno. */
function currentGuide(){ return current; }
/** @param {any} handle */
function setCurrentGuide(handle){ current = handle; }
/** Un turno, un bloque. Se llama al empezar cada turno. */
function resetGuide(){ current = null; }

/** Palabras significativas, sin acentos y sin las de dos letras. */
function words(text){
  const out = new Set();
  String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9ñ\s]/g, ' ').split(/\s+/)
    .forEach(word => { if(word.length > 2) out.add(word); });
  return out;
}

/** Cuánto se parecen dos textos, de 0 a 1. */
function similarity(a, b){
  if(!a.size || !b.size) return 0;
  let shared = 0;
  for(const word of a) if(b.has(word)) shared++;
  return shared / (a.size + b.size - shared);
}

/**
 * El botón, ya construido y sin colgar de ningún mensaje.
 *
 * @param {{text?: string, label?: string, tour?: boolean, shown?: boolean}} [spec]
 */
function buildGuide(spec){
  spec = spec || {};
  const body = document.createElement('button');
  body.type = 'button';
  body.className = 'guide';
  body.dataset.empty = spec.text ? 'false' : 'true';
  const text = document.createElement('span');
  text.className = 'guide__tx';
  set(text, spec.text || '');
  const act = document.createElement('span');
  act.className = 'guide__act';
  const label = document.createElement('span');
  label.className = 'guide__actx';
  label.textContent = spec.shown ? AGAIN : (spec.label || (spec.tour ? TOUR : IDLE));
  const arrow = document.createElement('span');
  arrow.className = 'guide__arrow';
  arrow.setAttribute('aria-hidden', 'true');
  arrow.textContent = '›';
  act.append(label, arrow);
  body.append(text, act);

  const handle = {
    node: body,
    text: text,
    label: label,
    shown: !!spec.shown,
    /** El texto que el bloque muestra, en palabras. */
    words(){ return words(text.textContent || ''); },
    /** @param {string} html */
    setText(html){
      set(text, html);
      body.dataset.empty = html ? 'false' : 'true';
    },
    /** Marca que la guía ya se mostró: la etiqueta pasa a «Ver otra vez». */
    markShown(){
      handle.shown = true;
      label.textContent = AGAIN;
      body.dataset.shown = 'true';
    },
    /**
     * El texto que el modelo escribió después de pedir la guía.
     *
     * Si dice lo mismo que el bloque, no se agrega: repetir es el defecto
     * que este módulo existe para evitar. Si aporta algo, se agrega como
     * párrafo adentro del bloque, así que tampoco se pierde.
     *
     * @param {string} plain
     * @returns {'repetido'|'agregado'|'vacío'}
     */
    absorb(plain){
      const incoming = String(plain || '').trim();
      if(!incoming) return 'vacío';
      /* La mitad de las palabras significativas compartidas alcanza para
         decir "es lo mismo": el bloque ya lo dice, y repetirlo abajo es el
         defecto que esto evita. Por debajo de eso se agrega, así que un dato
         nuevo nunca se pierde. */
      if(similarity(handle.words(), words(incoming)) >= 0.5) return 'repetido';
      const extra = document.createElement('span');
      extra.className = 'guide__more';
      extra.textContent = incoming;
      text.append(extra);
      return 'agregado';
    }
  };
  return handle;
}

export { AGAIN, IDLE, TOUR, buildGuide, currentGuide, markShown, resetGuide, setCurrentGuide };

/**
 * La etiqueta de un botón de guía ya montado: de «Mostrar en pantalla» a
 * «Ver otra vez». Se llama cuando la guía efectivamente se mostró, y no antes:
 * si el halo no llegó a encenderse, el botón tiene que seguir ofreciendo.
 *
 * @param {Element|null} node
 */
function markShown(node){
  const found = node instanceof Element ? node.closest('.guide') : null;
  if(!(found instanceof HTMLElement)) return false;
  found.dataset.shown = 'true';
  const label = found.querySelector('.guide__actx');
  if(label) label.textContent = AGAIN;
  return true;
}
