# Ejecución — primera instalación y superficie del agente

Rama `aurora-onboarding-surface`. Cada rebanada se cerró con su prueba en
verde. Lo que se midió y lo que no, está dicho.

## Línea base (antes de cambiar nada)

| # | Tarea | Estado | Evidencia |
|---|---|---|---|
| 0.1 | Suite del servidor de desarrollo, completa, sobre el commit base | cerrado | `git stash` + corrida completa: **56 fallan, 336 pasan, 37 salteadas** (15,8 min). El detalle queda en `/tmp/av-base.log` y la lista de fallos en `/tmp/av-base-fails.txt`. |
| 0.2 | El host real (`deno task app`) arranca | cerrado | `Listening on http://127.0.0.1:4331/` con `XDG_CONFIG_HOME` aislado; `/healthz` responde `ok`. |

**Por qué hay 56 fallos de base.** La suite creció mucho más allá de las cuatro
pruebas que documentaba la memoria del proyecto: hoy son 17 archivos y ~430
pruebas. Los 56 fallos viven en `document-recovery` (11), `agentmind` (11),
`first-pass-fixtures` (8), `profile-memory` (5), `chat-upgrades` (4),
`integrity` (4), `document-generalization` (3) y otros. Son afirmaciones que
quedaron viejas después de las reconstrucciones de la tubería de ingesta —varios
son `TypeError: Cannot read properties of undefined (reading 'amount')`—, no
regresiones de este trabajo. La comparación de conjuntos está más abajo.

## Rebanada 1 · Bienvenida y permisos de IA

| # | Tarea | Estado |
|---|---|---|
| 1.1 | Módulo, marcado y estilos de la pantalla de bienvenida | cerrado |
| 1.2 | Puerta de arranque: primera instalación entra a la bienvenida | cerrado |
| 1.3 | Iniciar sesión desde la bienvenida, con estados en pantalla | cerrado |
| 1.4 | Borrar el ajuste de identidad sin IA; permiso de plan obligatorio | cerrado |
| 1.5 | Prueba de superficie A1–A4 | cerrado |

**Qué se construyó.** `src/app/splash.js` (decisión, estados, recuerdo de la
respuesta), `src/styles/splash.css`, el marcado en `index.html` y la marca
compartida como `<symbol id="av-mark">` —una sola copia del trazo, usada por el
rail y por la bienvenida—. La puerta se abre sólo con host, sin sesión y con la
respuesta no recordada; no bloquea el arranque, así que la app termina de
cargar detrás y al conectar aparece el cajón del extracto, que es la secuencia
pedida.

**Permisos.** `session.js` pide siempre `openid profile email offline_access
resource.invoke chatgpt.tokens.use.direct`; `usePlan` queda como lectura del
scope otorgado, no como un ajuste. Se borraron el interruptor `[data-plan]`, el
`togglePlan`, el binding `chatgpt_plan`, el método `plan()` de la sesión y la
condición duplicada `usePlan` en `host/lib/openai.js` (el scope decide, en un
solo lugar). Una cuenta vieja con identidad sola ahora dice qué falta y ofrece
el botón que lo arregla.

**Evidencia.** `e2e-aurora/splash.spec.ts` (A1–A5) sobre `deno task app` en
perfil aislado: 5 de 5. El A2 corre un inicio de sesión real —el host anota el
intento y el listener de retorno recibe el enlace— sin abrir el navegador de
nadie, porque el host arranca con un `PATH` sin `xdg-open`. Capturas:
`capturas/18-bienvenida-primera-instalacion.png`,
`capturas/19-bienvenida-esperando-autorizacion.png`.

## Rebanada 2 · Página de retorno con el velo de Aurora

| # | Tarea | Estado |
|---|---|---|
| 2.1 | Página del host con velo, marca, estado y siguiente paso | cerrado |
| 2.2 | Conectar la página con el servidor de retorno | cerrado |
| 2.3 | Prueba de superficie A5 y captura | cerrado |

**Qué se construyó.** `host/lib/oauth-page.js`: documento autocontenido —otro
origen, sin hoja de estilos y sin red— con el velo en un shader propio, la
marca, la tipografía, el acento del tema y una página por final: autorizado,
rechazado, enlace ajeno, enlace usado, vuelta incompleta, dirección inválida y
método no permitido. `auth.js` sirve esas páginas en vez del `<p>` de antes.

**Dos defectos reales que encontró la verificación.**
1. La entrada con opacidad cero dejaba la página vacía sobre el velo cuando el
   navegador frena la animación —el caso de una pestaña en segundo plano—. Se
   quitó la animación de entrada: el movimiento lo pone el velo. La prueba
   ahora afirma `opacity === '1'` y que el centro del panel recibe el puntero
   (`elementFromPoint`), que mide orden de pintado y no presencia.
2. Una comilla invertida dentro de un comentario CSS, dentro de un template
   literal, rompió el módulo entero: el host no podía importar la página y el
   inicio de sesión fallaba sin decir nada visible. Se encontró pidiéndole el
   binding `chatgpt_login` al host de verdad, no en la suite.

**Evidencia.** `e2e-aurora/oauth-page.spec.ts` contra el listener real: los
cuatro finales alcanzables, más dirección ajena y método no permitido.
Capturas: `capturas/17-vuelta-openai-conectada.png`,
`capturas/16-vuelta-openai-rechazada.png`. El final "enlace ya utilizado" es
defensivo: medido, la puerta se cierra 2 ms después de la primera respuesta, así
que no se puede alcanzar desde afuera y la suite no lo afirma.

## Rebanada 3 · Catálogo de superficie

| # | Tarea | Estado |
|---|---|---|
| 3.1 | Módulo de catálogo: declarado + estructural, con estado y puerta | cerrado |
| 3.2 | `screen.js` lee el catálogo en lugar de su propia copia | cerrado |
| 3.3 | Prueba de superficie A6, A7 | cerrado |

**Qué se construyó.** `src/agent/sdk/surface.js` enumera lo que el producto
declara (`data-od-id`) **y todo lo que se puede operar** (botones, campos,
enlaces, selectores, tablas, lienzos) en toda pantalla, cerrada o no. Cada
región sabe: su superficie, su estado —`visible`, `offscreen`, `offview`,
`closed`, `conditional`— y sus puertas (`ir a la vista`, `abrir la ingesta`,
`abrir los ajustes`, `desplazar`). El id de un control sin nombre propio se
deriva de su dueño, su grupo (`data-set`) y su clave, y se recalcula igual dos
veces, que es lo que permite buscarlo y después señalarlo.

**Lo que esto agrega, medido.** El catálogo pasó de 52 regiones declaradas a
~115 direccionables: el selector de período, el de moneda, las 22 filas de
Ajustes, el modelo, el clip de adjuntar. `screen.js` —el que responde
`inspect_ledger kind:'screen'`— ya no tiene su propia copia del inventario: la
pregunta al catálogo y devuelve además el paso que hace falta para llegar.

**Evidencia.** `e2e-aurora/surface.spec.ts` A6 y A7: toda región declarada está
en el catálogo salvo la bienvenida (que no tiene agente al mismo tiempo); todo
control de Ajustes está en el catálogo; cada entrada se lleva a la pantalla con
caja real, o se declara condicional; y un botón inyectado en tiempo de
ejecución, sin `data-od-id` y sin id, se ve, se busca y se señala sin tocar el
agente.

## Rebanada 4 · Alcance del apuntamiento

| # | Tarea | Estado |
|---|---|---|
| 4.1 | Resolver puertas: abrir cajón, abrir ajustes, viajar de vista | cerrado |
| 4.2 | Prueba de superficie A8 | cerrado |

**Qué se construyó.** `Spot.start` resuelve las puertas del catálogo: abre el
cajón de la ingesta, abre los ajustes —cerrando el otro, porque señalar algo
detrás de un velo es señalar nada—, viaja a la vista del objetivo y lo desplaza.
Tres defectos reales aparecieron y se corrigieron en el camino:

1. **El halo quedaba detrás de Ajustes.** `#fx`/`.pin`/`.spotbar` estaban en
   z-index 122–124 y el diálogo en 200: el agente decía que señalaba y la
   persona no veía nada. Ahora están por encima (220–222).
2. **El margen superior del halo rechazaba el cajón.** La guarda de 44 px
   existe para no encerrar contenido tapado por la barra fija de la columna;
   aplicada al cajón, que ocupa su propio espacio hasta el borde, dejaba el
   botón de cerrar sin poder señalarse.
3. **Un halo que se encendía para morir.** Si el objetivo existía y ninguna
   puerta podía traerlo, el halo se encendía y se apagaba solo 1,8 s después.
   Ahora sólo se encienden los objetivos con puerta; el resto se declara
   condicional.

**Evidencia.** A8: la ingesta cerrada se abre y el halo encierra algo de
adentro con caja real; un control de Ajustes —que el agente conoce sólo por su
nombre— abre el diálogo y se encierra; un objetivo de otra vista viaja y se
encierra. Capturas: `capturas/05-senala-en-ajustes` (probe), y las de la
rebanada 6 en el paquete.

## Rebanada 5 · Duración

| # | Tarea | Estado |
|---|---|---|
| 5.1 | Ritmo por defecto más largo y migración del valor guardado | cerrado |
| 5.2 | Prueba de superficie A9 | cerrado |

**Qué se cambió.** `tourPace` pasa de `2400` a `3600` ms por defecto, con
opciones `2400 · Ágil / 3600 · Normal / 5400 · Pausado`, y un `2400` guardado
por la versión anterior se mueve al nuevo default (ese valor era el "Normal"
viejo). La etiqueta del control ahora dice para qué sirve: es lo que dura el
halo sobre cada lugar.

**Evidencia.** A9: el ajuste se cambia por su control en Ajustes, el recorrido
de dos pasos sigue en el paso 0 a los 4 s —el doble del ritmo viejo— y avanzó a
los 6 s. A10: un `av.settings` guardado con `tourPace: 2400` arranca en 3600, y
un `5400` elegido a mano se respeta.

## Rebanada 6 · Wine

| # | Tarea | Estado |
|---|---|---|
| 6.1 | Instalar y lanzar el paquete de Windows bajo Wine | cerrado |
| 6.2 | Medir la superficie servida: bienvenida y apuntamiento | cerrado |
| 6.3 | Prueba de superficie A10 y capturas | cerrado |

**Qué se hizo.** Se subió la versión a 1.4.0 y se compiló el instalador real
(`deno task build:windows` con NSIS sin `sudo`):
`prod/Aurora-1.4.0-windows-x64-setup.exe`, SHA-256
`95aac69e8d1eb2eb8285d63268d8d688bd651370defead33ec213bf9c751bb80`. Se instaló
en silencio bajo Wine y se lanzó el `.exe` instalado; el origen de loopback que
imprime es el que se midió.

**Evidencia.** `e2e-aurora/wine-surface.spec.ts` con
`AV_PACKAGE_ORIGIN=http://127.0.0.1:45167`: 3 de 3. El paquete sirve la
bienvenida entera —panel, marca, botón de 44 px, velo dibujando— y la abre
cuando corresponde; con la cuenta ya conectada entra directo y Ajustes muestra
el permiso otorgado sin ningún interruptor que lo baje; y el catálogo del
paquete alcanza lo que está detrás de una puerta (Ajustes se abre y el halo se
dibuja encima). Capturas:
`capturas/20-paquete-windows-bienvenida.png`,
`capturas/21-paquete-windows-apuntando.png`.

## Comparación contra la línea base

Misma suite, mismo comando. Diferencia de conjuntos entre
`/tmp/av-base-fails.txt` (base) y la corrida con los cambios:

| Conjunto | Pruebas |
|---|---|
| Sólo en la base (arregladas por este trabajo) | `aurora.spec.ts 7.3` — era una prueba vieja: subía un CSV sólo-UYU y hacía clic en un botón USD que ya no existe, porque el selector ahora ofrece sólo las monedas del archivo. Se reescribió para medir la verdad actual: el selector no ofrece lo que no hay, y el agente recibe la negativa **con su razón**. |
| Sólo con los cambios (nuevas) | Las once de `splash/oauth-page/surface` —medían el host instalado y corrían contra un navegador sin host—: ahora viven en `playwright.host.config.ts` y están en `testIgnore` de la suite de desarrollo. `agentsettings.spec.ts:23` afirmaba el interruptor de identidad sin IA que el usuario pidió borrar: se reescribió para afirmar el permiso otorgado como hecho. `chat.spec.ts 6.2b` buscaba "palanca" y encontraba un botón del chat que dice lo mismo: se corrigió el ranking —lo declarado pesa más que un control— y las sugerencias salieron del catálogo. |

## Defectos de producto encontrados por el camino

1. `configure_view` devolvía `{ok:false}` pelado cuando la moneda no existía, y
   la negativa sin razón deja al modelo inventando un tipo de cambio. Ahora la
   negativa sale de `set_currency`, que es quien la explica.
2. `presentation.js` ignoraba el resultado de `set_currency` en el camino de
   aplicación: el modelo podía decir "listo" sobre un cambio que no ocurrió.
3. El halo era invisible detrás de Ajustes (z-index).
4. El margen de 44 px impedía señalar el cajón.
5. Un halo podía encenderse para apagarse solo (sin puerta y sin caja).
6. Cinco controles de Ajustes compartían el id derivado `settings:auto`, así que
   el catálogo guardaba uno y perdía cuatro.
7. El cuerpo del diálogo de Ajustes se construía recién al abrirlo: el agente no
   podía ver ni señalar nada de adentro antes de eso.

## Lo que NO se construyó, a propósito

- **El diálogo de período personalizado** (`<dialog>` modal): el motor lo pinta
  en la capa superior, por encima del halo. Señalar un campo de adentro
  encendería un halo invisible detrás, así que el agente no lo ofrece: el botón
  "Rango" que lo abre sí está en el catálogo.
- **Las sugerencias del compositor**: son la voz del agente escrita como botón,
  no un lugar. Están fuera del catálogo.
- **Completar un inicio de sesión real contra OpenAI en la suite**: necesita una
  persona frente al navegador. Se prueba el arranque del intento, el pedido de
  permisos, la vuelta del listener y el camino de error.
- **La página "este enlace ya se utilizó"**: defensiva; la puerta se cierra 2 ms
  después de la primera respuesta, así que no es alcanzable desde afuera.
- **La ventana nativa bajo Wine**: WebView2 no dibuja ahí. Se mide el origen de
  loopback, que es el archivo que el cliente recibe.
