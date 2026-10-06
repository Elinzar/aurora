/* ================================================================
   LOS FORMATOS QUE EL PRODUCTO SABE LEER
   ------------------------------------------------------------
   Esta lista vivía en dos lugares que ya no se hablaban.

   `host/lib/dialog.js` ofrecía en el diálogo del sistema `*.csv`,
   `*.pdf`, … y además `*.json` — que ningún lector sabe abrir. El primer
   filtro era `Extractos y datos (*.csv)`, y GTK abre el diálogo con el
   primero seleccionado: **la ventana abría mostrando únicamente CSV**. Y
   como el glob de GTK distingue mayúsculas, un banco que exporta
   `EXTRACTO.CSV` no aparecía nunca. De ahí el "me pide un archivo y no
   lo encuentra".

   `src/agent/sdk/picker.js` aceptaba otra lista, con tipos MIME y
   extensiones mezclados, y otra vez sin `json`.

   Dos listas para lo mismo es la forma garantizada de que el diálogo y el
   lector discrepen. Ahora hay una, y los dos la importan.
   ================================================================ */

/** Todo lo que hay un decodificador detrás. Orden de presentación. */
const EXTENSIONS = ['csv', 'tsv', 'txt', 'xlsx', 'xls', 'ods', 'pdf', 'png', 'jpg', 'jpeg'];

/** Los que son texto y se decodifican con la regla de codificación. */
const TEXT = ['csv', 'tsv', 'txt'];

/** Los que se adjuntan como páginas de imagen para ChatGPT Vision. */
const IMAGES = ['png', 'jpg', 'jpeg'];

/** Los que son una hoja de cálculo. */
const SHEETS = ['xlsx', 'xls', 'ods'];

/** Un glob de GTK que no distingue mayúsculas: `csv` → `*.[cC][sS][vV]`.
 *  La comparación de GTK es case-sensitive y los bancos no respetan
 *  minúsculas, así que `*.csv` solamente esconde la mitad de los archivos. */
const glob = (ext) => '*.' + ext.split('').map((c) => `[${c}${c.toUpperCase()}]`).join('');

/** El patrón equivalente para WinForms, que no entiende clases de carácter.
 *  `*.csv` basta ahí: la comparación de Windows ya es insensible a
 *  mayúsculas. Cada plataforma recibe la sintaxis que entiende, desde la
 *  misma lista. */
const windowsFilter = () =>
  FORMAT_FILTERS.map((f) => `${f.label}|${f.patterns.map((p) => p.replace(/\[[a-z]\]/g, '*')).join(';')}`).join('|');

/** Los filtros del diálogo, en el orden en que se ofrecen. El primero es el
 *  que GTK selecciona al abrir, así que es el que tiene que ser "todo lo que
 *  el producto lee" y no un formato suelto. "Todos los archivos" va último a
 *  propósito: alcanzable, nunca por defecto. */
const FORMAT_FILTERS = [
  { label: 'Extractos y datos', patterns: EXTENSIONS.map(glob) },
  { label: 'PDF', patterns: [glob('pdf')] },
  { label: 'Imágenes', patterns: IMAGES.map(glob) },
  { label: 'Todos los archivos', patterns: ['*.*'] },
];

export { EXTENSIONS, FORMAT_FILTERS, IMAGES, SHEETS, TEXT, glob, windowsFilter };
