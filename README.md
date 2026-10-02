# Aurora Veil

Instrumento de lectura de extractos bancarios. WebGL para el campo y los
gráficos, DOM para el texto, y un agente que **explica los números y los
encuadra en pantalla** — nunca los tapa.

```bash
npm install
npm run dev      # http://localhost:4321/index.html
npm test         # suite funcional (Playwright): 78 pruebas
npm run probe    # sondas de diagnóstico: imprime, no afirma
```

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

También ejecuta. "Pasame a modo claro", "compactá la pantalla", "abrí los
ajustes" no son respuestas: son acciones.

## Ajustes

`src/app/settings.js` es donde el sistema de diseño se configura en runtime:
tema (auto / oscuro / claro), acento (oro, jade, cobalto), densidad, movimiento,
y las dos preferencias del agente —annotaciones al señalar y señalar sin
pedirlo—. Debajo, el bloque de datos: cuántos movimientos hay, de qué cuentas y
monedas, de qué período, y de dónde salieron, con descarga del CSV y borrado.

Dos invariantes, y la suite las verifica:

- **Un tema es una re-declaración completa.** Los shaders del campo leen los
  mismos tokens que el DOM, así que cambiar de tema repinta pantalla y canvas en
  el mismo fotograma. El oscuro es el default del producto; el claro baja el
  acento a un bronce para que siga clearing 4.5:1 sobre papel.
- **El agente acciona las preferencias por la misma ruta que el control.** No
  hay dos caminos para cambiar el estilo.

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
src/spot/               el halo y sus anotaciones
src/app/                nav · intake · files · redraw · settings · wire
docs/design-system.md   el sistema, y por qué
```

`window.AV` es la única superficie pública: la usan la suite y el agente para
enumerar la pantalla.

## Datos

- **Tu extracto**: CSV o TXT exportado del banco. Se sniffean las columnas y el
  signo; no hay que renombrar nada. Se procesa entero en el navegador.
- **Demostración**: 150 días, UYU y USD, ingresos y egresos, generados con una
  semilla fija y marcados como ficticios donde aparecen.
- **Las dos monedas nunca se suman.** El extracto no trae tipo de cambio y
  cualquier tasa que invente el producto haría falso cada número en pantalla.

## Requisitos

Chromium con WebGL2. Sin build step, sin bundler, sin red en runtime: los
módulos son ES modules nativos y las hojas son CSS plano. Un servidor
estático es todo lo que hace falta.