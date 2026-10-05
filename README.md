# Aurora Agente Personal Financiero

Instrumento de lectura de extractos bancarios. WebGL para el campo y los
gráficos, DOM para el texto, y un agente que **explica los números y los
encuadra en pantalla** — nunca los tapa.

```bash
npm install
npm run dev      # http://localhost:4321/index.html
npm test         # suite funcional (Playwright)
npm run probe    # sondas de diagnóstico: imprime, no afirma
npm run fixtures # regenera los extractos de prueba de e2e-aurora/fixtures/
```

## Qué lee, de verdad

La app lo dice y la suite lo comprueba contra `e2e-aurora/fixtures/ground-truth.json`,
que es el mismo `datos-demo-5m.csv` reexpresado en seis formatos. Ningún formato
se prueba con un ejemplo inventado, y ninguna prueba mira una captura.

Medido sobre una página real de 46 movimientos, leída a imagen:

| DPI | filas completas | importes correctos |
|---|---|---|
| 150 | 31 de 46 | 32 |
| 200 | 40 de 46 | 42 |
| **300** | **45 de 46** | **46 de 46** |
| 400 | 43 de 46 | 45 |

300 es el pico, y no cuesta más tiempo que 200. Ese número es el que va en el
aviso que recibe el usuario cuando su extracto viene escaneado.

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
src/agent/sdk/          el SDK: tools · agent · screen · decode · rapidocr ·
                        tables · store · providers · openrouter · oauth · picker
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

El agente **lee el extracto que sea**. Todo se decodifica en la página, desde
`vendor/`, sin red y sin depender de que la app esté instalada:

| Llega como | Se lee con | Y da |
|---|---|---|
| CSV con `;` y coma decimal, TSV, TXT de ancho fijo | `parse_delimited` | detección de delimitador, codificación y convención de signo |
| XLSX, XLS, ODS | `parse_workbook` | hojas, y la hoja del extracto elegida con el por qué |
| PDF con capa de texto | `parse_pdf` | la tabla se reconstruye por posición de glifos, sin plantilla |
| PDF escaneado | `ocr_pdf` | OCR real: PP-OCRv5 sobre ONNX Runtime Web, 300 DPI |
| Una foto del estado de cuenta | `ocr_pdf` | la misma ruta, sin DPI que resolver |

Después, siempre la misma cadena: `profile_table` → `validate_extract` →
`commit_extract`, y un veredicto en palabras antes de que nada entre.

- **Tu extracto**: el archivo que dejes caer. Se sniffean las columnas y el
  signo; no hay que renombrar nada.
- **Demostración**: 5 meses, UYU y USD, ingresos y egresos, con una semilla
  fija y marcado como ficticio donde aparece.
- **Las dos monedas nunca se suman.** El extracto no trae tipo de cambio y
  cualquier tasa que invente el producto haría falso cada número en pantalla.
- **Un escaneo se avisa como escaneo.** Un dígito leído de una imagen es
  indistinguible de uno impreso: el agente lo dice siempre, con la confianza y
  la tasa de acierto medida.

## Requisitos

Chromium con WebGL2, y WASM con SIMD — en cualquier navegador de los últimos
cuatro años. Sin build step, sin bundler, sin red en runtime: los módulos son
ES modules nativos, las hojas son CSS plano y los decodificadores están en
`vendor/`. Un servidor estático es todo lo que hace falta.

Instalado como app, el host es Deno (`deno task app` sin ventana, `deno task
desktop` con ventana nativa) y manda `Cross-Origin-Opener-Policy` y
`Cross-Origin-Embedder-Policy` para que el OCR corra con 4 hilos.

### Hablarle a la ventana sin pegarle una clave

La ventana nativa no tiene dónde pegar una clave: no hay consola, ni un
diálogo de ajustes al que llegar antes de que la app arranque, y las dos
respuestas obvias están mal. Escribir la clave en el almacén del sistema desde
una prueba instala una credencial en la máquina de alguien como efecto
colateral; guardarla en `localStorage` es justo lo que `setKey` se niega a
hacer. Así que el host puede entregarle una clave que **sólo existe en
memoria**, mientras la ventana viva:

```sh
AV_AGENT_KEY=<clave> \
AV_AGENT_MODEL=stealth/space-bunny-alpha \
AV_AGENT_SMOKE='¿En qué gastaste más este mes?' \
deno task desktop
```

`AV_AGENT_KEY` y `AV_AGENT_MODEL` Reachan el `configure(patch, {persist:false})`
del propio SDK — la misma ruta que la app, con la persistencia apagada. La
clave no llega a `localStorage` ni al keystore, y desaparece con la ventana.
`AV_AGENT_SMOKE` es una sola pregunta, preguntada dentro de la ventana con su
propio motor (WebKitGTK, el CSP del paquete, la red real) y contestada por
stdout, que es el único lugar donde sobrevive un log de una ventana nativa.
Es lo que permite verificar el agente en modo escritorio de verdad en vez de
medir el navegador suponiendo que el producto es el mismo.