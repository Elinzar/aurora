# Aurora Agente Personal Financiero

Instrumento de lectura de extractos bancarios. WebGL para el campo y los
gráficos, DOM para el texto, y un agente que **explica los números y los
encuadra en pantalla** — nunca los tapa.

La aplicación de escritorio es autocontenida sobre Deno. Para desarrollar y generar la versión de producción:

```sh
deno task app:dev
deno task build
deno task desktop
deno task build:prod
```

`master` es desarrollo; `production` arranca vacío y no incluye movimientos de demostración. [Modos y empaquetado](docs/production.md). El modelo se elige en Ajustes (lista, búsqueda o ID propio); el predeterminado es GPT-5.6-Luna.

El agente expone ocho herramientas orientadas al extracto, con preferencias que controlan navegación, resaltado y recorridos. Los tokens se cifran con AES-GCM y una clave del almacén del sistema; cada escritura tiene sal y nonce propios, reemplazo atómico y una generación anterior recuperable. Las credenciales nunca llegan a la página ni a localStorage. Las conversaciones y el extracto se guardan en la bóveda cifrada.

[Plan y checklist](planning/chat-agent-production.md) · [Registro de ejecución](execution/chat-agent-production.md)

El siguiente tooling con npm es sólo para pruebas y vistas de desarrollo:

```bash
npm install
npm run dev      # http://localhost:4321/index.html
npm test         # suite funcional (Playwright)
npm run probe    # sondas de diagnóstico: imprime, no afirma
npm run fixtures # regenera los extractos de prueba de e2e-aurora/fixtures/
```

## Qué lee, de verdad

Los formatos estructurados se prueban contra datos sintéticos con resultados
esperados independientes. Las imágenes y páginas escaneadas se envían como
imágenes de alta resolución a ChatGPT Vision; Aurora ya no incluye un modelo de
reconocimiento local. Eso requiere una conexión autenticada con ChatGPT.

## Qué es

Una app de una sola idea: el usuario abre el extracto y quiere saber, en diez
segundos, cómo viene el mes y qué puede hacer al respecto. Todo lo demás
existe para que pueda desconfiar del número.

- **Pulso** — un veredicto, la frase que lo explica, cuatro cifras, una palanca
  que recalcula el mes mientras la movés, el flujo diario, el reparto con curva
  de Pareto, y cuatro hallazgos con su causa.
- **Órbita** — la carga fija mensual, su evolución mes a mes y los cargos
  recurrentes detectados por repetición en los movimientos del propio usuario.
- **Registro** — densidad de 90 días con brush, filtros, y un detalle por
  categoría.

## La capa WebGL

- `src/gl/veil.js` — un fragment shader de campo completo pinta el sustrato con
  fbm de ruido de valor. La paleta llega por uniform desde los tokens; no hay
  un solo color constante ahí adentro.
- `src/gl/halo.js` — **un solo pase** para el halo. Itera sobre los rects
  objetivo, saca la SDF de cada uno y perfora un agujero real por objetivo. El
  anillo se apoya en el cero de esa SDF, con escuadras en las esquinas, cuatro
  ticks de retícula afuera y una onda de brillo que recorre el perímetro. Los
  grupos llevan un marco unión punteado 21px más afuera.
- `src/gl/stage.js` — dos batchers instanciados: rectángulo redondeado por SDF
  para barras y cápsula por SDF para polilíneas y arcos. Un
  `drawArraysInstanced` por tipo de primitiva, sin librerías.

## El agente no tiene una tabla de respuestas

`src/agent/places.js` es el registro: cada región direccionable de la app **se
declara una vez**, con sus objetivos, sus textos alternativos y una nota que
puede ser función y hablar con los números del momento. `src/agent/resolve.js`
resuelve una pregunta contra esas declaraciones, contra el DOM vivo y contra
las filas. Una región construida mañana es señalable el mismo día, sin tocar
el motor.

Puede señalar un elemento, varios, o un recorrido paso a paso con ‹ ›. La nota
que escribe va **al costado del halo, no encima**: la geometría lo garantiza
y la suite lo verifica en catorce casos.

El agente importa, categoriza y corrige movimientos con una vista previa y confirmación. Las acciones de lectura respetan las preferencias de navegación.

## Ajustes

`src/app/settings.js` es donde el sistema de diseño se configura en runtime:
tema (auto / oscuro / claro), acento (oro, jade, cobalto), densidad, movimiento,
nombre, modelo y preferencias del agente: navegación automática, resaltado suave, botones o sólo texto; inicio, final y ritmo de recorridos; anotaciones. Debajo, el bloque de datos: cuántos movimientos hay, de qué cuentas y
monedas, de qué período, y de dónde salieron, con descarga del CSV y borrado.

Dos invariantes, y la suite las verifica:

- **Un tema es una re-declaración completa.** Los shaders del campo leen los
  mismos tokens que el DOM, así que cambiar de tema repinta pantalla y canvas en
  el mismo fotograma. El oscuro es el default del producto; el claro baja el
  acento a un bronce para que siga clearing 4.5:1 sobre papel.
- **Las preferencias se aplican en ejecución.** El agente no puede habilitar más intervención por su cuenta.

## Estructura

```text
index.html              punto de entrada; el markup y los links
src/main.js             carga el grafo de módulos y publica window.AV
src/styles/             tokens + una hoja por área
src/gl/                 core · veil · halo · stage
src/data/               taxonomy · state · ingest · demo · analytics
src/charts/             anim · flow · rings · trend · density · labels
src/views/              pulso · orbita · registro
src/agent/              places · resolve · tours · answer
src/agent/sdk/          el SDK: tools · agent · screen · decode ·
                        tables · store · providers · oauth · picker · presentation
src/spot/               el halo y sus anotaciones
src/app/                nav · intake · files · redraw · settings · wire
host/                   el host Deno: servidor, puente, diálogos, tokens
vendor/                 decodificadores, en el repo (ver vendor/README.md)
e2e-aurora/             la suite, el generador de extractos y los fixtures
docs/design-system.md   el sistema, y por qué
```

`window.AV` es la única superficie pública: la usan la suite y el agente para
enumerar la pantalla.

## Datos

El agente procesa los formatos esperados dentro de la app. CSV, Excel y el
texto seleccionable de los PDF se decodifican localmente desde `vendor/`;
fotos y páginas escaneadas se leen con ChatGPT Vision:

| Llega como | Se lee con | Y da |
|---|---|---|
| CSV con `;` y coma decimal, TSV, TXT de ancho fijo | `parse_delimited` | detección de delimitador, codificación y convención de signo |
| XLSX, XLS, ODS | `parse_workbook` | hojas, y la hoja del extracto elegida con el por qué |
| PDF con capa de texto | `parse_pdf` | la tabla se reconstruye por posición de glifos, sin plantilla |
| PDF escaneado o incompleto | `import_statement` → ChatGPT Vision | imágenes de las páginas, recuperación con referencias por página |
| Una foto del estado de cuenta | `import_statement` → ChatGPT Vision | la imagen original como entrada visual de alta resolución |

Las vistas previas estructuradas validan el perfil y la cobertura; las imágenes
y PDF irregulares se recuperan con registros respaldados por página. Sólo se
agregan filas después de validar que la fuente esté cubierta.

- **Tu extracto**: el archivo que dejes caer. Se sniffean las columnas y el
  signo; no hay que renombrar nada.
- **Demostración**: 5 meses, UYU y USD, ingresos y egresos, con una semilla
  fija y marcado como ficticio donde aparece.
- **Las dos monedas nunca se suman.** El extracto no trae tipo de cambio y
  cualquier tasa que invente el producto haría falso cada número en pantalla.
- **La cobertura se valida por página.** Para una lectura visual, cada página
  debe respaldar movimientos o una exclusión justificada antes de importar.

## Requisitos

Chromium con WebGL2 — en cualquier navegador de los últimos cuatro años. No hay
build step ni bundler: los módulos son ES modules nativos, las hojas son CSS
plano y los decodificadores están en `vendor/`. Leer imágenes requiere una
conexión autenticada con ChatGPT; el resto del trabajo local funciona sin ella.

Instalado como app, el host es Deno (`deno task app` sin ventana,
`deno task desktop` con ventana nativa). La cuenta y el token de ChatGPT quedan
en el host; la vista web envía solicitudes de visión por el puente local.
