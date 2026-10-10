/* APP/WINDOW-BAR */

/* ================================================================
   LA BARRA QUE REEMPLAZA AL MARCO DEL SISTEMA
   ------------------------------------------------------------
   Una sola pregunta decide todo: ¿el host dibuja el marco, o lo
   dibujamos nosotros? El host contesta `window_controls` cuando hay
   ventana propia, y en el navegador esa ruta no existe: la barra no
   aparece y el marco del sistema se queda donde está.

   Los controles no son adornos. Un botón de cerrar que esconde la
   ventana en vez de cerrarla es peor que no tener botón, así que el
   host llama a la API y después deja el proceso.
   ================================================================ */

/** El proxy que inyecta `deno desktop`, cuando hay ventana. */
function bindings(){
  try {
    return (typeof globalThis !== 'undefined' ? globalThis.bindings : undefined) || null;
  } catch { return null; }
}

/** Una llamada al host, por el transporte que exista. Nunca tira. */
async function ask(name, args){
  const b = bindings();
  if(b && typeof b[name] === 'function'){
    try { return await b[name](args || {}); } catch { return null; }
  }
  try {
    const res = await fetch('/api/bridge/' + encodeURIComponent(name), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(args || {})
    });
    /* Un servidor de archivos contesta 404: eso es "no hay host", no un error. */
    if(res.status === 404 || res.status === 405) return null;
    return await res.json();
  } catch { return null; }
}

export async function wireWindowBar(){
  const bar = document.getElementById('wbar');
  if(!bar) return false;

  const answer = await ask('window_controls', {});
  if(!answer || !answer.ok || !answer.frameless) return false;
  /* En Linux el marco del compositor sigue estando: pedir la ventana sin marco
     no lo saca. Dibujar la nuestra igual dejaría dos barras. Linux usa la del
     sistema hasta que eso se arregle. */
  if(answer.os !== 'windows') return false;

  document.body.dataset.frame = 'own';

  const boton = (id, nombre) => {
    const el = document.getElementById(id);
    if(el) el.addEventListener('click', () => ask(nombre, {}));
  };
  boton('wbar-min', 'window_minimize');
  boton('wbar-max', 'window_maximize');
  boton('wbar-close', 'window_close');

  /* Arrastre: el host le pasa el gesto a Windows, que ya sabe mover una
     ventana. En Linux contesta con el gesto del gestor de ventanas, y acá
     no queda nada por hacer. */
  bar.addEventListener('pointerdown', (ev) => {
    if(ev.button !== 0) return;
    if(ev.target instanceof Element && ev.target.closest('button')) return;
    ask('window_drag', {});
  });

  /* Doble clic en la barra maximiza, como en cualquier ventana. */
  bar.addEventListener('dblclick', (ev) => {
    if(ev.target instanceof Element && ev.target.closest('button')) return;
    ask('window_maximize', {});
  });

  return true;
}

wireWindowBar();