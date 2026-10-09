# Execution ledger — ingesta verificable

Rama `refactor/modular-system-instructions`. Fecha 2026-10-09. Ningún commit.

## Qué se construyó

| Archivo | Qué hace |
| --- | --- |
| `src/agent/sdk/statement-profiles.js` | Perfiles por banco como datos: etiquetas de columna, convención de signo (`flip`), filas excluidas, renglón de total, patrón de cuenta, diferencia declarada. Perfiles: `itau-uy-visa`, `brou-uy-account`, `tabla-generica-con-total`. |
| `src/agent/sdk/pdf-native-tables.js` | Geometría de la capa de texto: columnas por borde derecho, fechas con y sin separador, asignación de renglones sueltos por bloque, totales impresos y números del encabezado. |
| `src/agent/sdk/reconciliation.js` | Suma con signo por moneda, comparación contra el total impreso, explicaciones declaradas por importe y recibo SHA-256 de las filas calculadas. |
| `src/agent/sdk/ingestion-router.js` | Decide la ruta por la evidencia del archivo: planilla y PDF con texto los lee el motor; imagen y PDF sin texto van a visión. |
| `src/agent/sdk/ingestion-contract.js` | `filePlan`, `computeTotals`, `ingestDeterministic` y la compuerta dentro de `appendMovements`. Una sola resolución de fila (`resolveRow`) para calcular y para escribir. |
| `src/agent/sdk/decode.js` | El libro de Excel lee la marca `hidden="1"` de su propio XML y vacía esas filas sin mover su número. |
| `src/app/files.js` | La carga local usa el router. El mensaje a la persona dice la ruta, las filas y la conciliación. |
| `src/app/intake.js` | El panel muestra la carga y la conciliación por archivo. |
| `src/app/test-api.js` | `AV.test` con `plan`, `ingest`, `inspect`, `compute`, `append`, `ledger`, `ingestion`, `staged`. Sólo existe con `?av_test=1`. |
| `e2e-aurora/ingesta-verificable.spec.ts` | 6 pruebas por la superficie real, con el corpus sintético y los 4 resúmenes del cliente. |

## Reglas que quedaron fijas

- El motor suma. El modelo nunca suma. `import_statement` exige un recibo que sólo emite `compute_totals` sobre las filas exactas.
- El motor tampoco tiene un camino privilegiado: `ingestDeterministic` calcula el recibo y después escribe.
- El total impreso manda. Lo que el modelo envíe en `printed_totals` sólo se acepta si coincide con el del documento.
- Cada diferencia necesita una explicación declarada y un número impreso que la respalde. El recargo del encabezado de Itaú entra por ahí.
- La procedencia es obligatoria: archivo, página u hoja, fila y ocurrencia.
- El cierre es propiedad del documento (digest), no de la copia adjuntada. Elegir dos veces el mismo archivo no duplica filas.
- El motor no inventa el sentido. Una columna que imprime el signo en algún renglón es una columna con signo; el renglón sin signo es positivo. Una columna de valores absolutos no dice el sentido, y esa fila se rechaza.

## Verificación

Prueba `e2e-aurora/ingesta-verificable.spec.ts`, Chromium, `workers=1`, sin modelo conectado, contra `node scripts/static-server.mjs 4321`. El 2026-10-09: **6 de 6 en verde** (12,4 s).

| Documento | Ruta | Filas | Suma del libro | Total impreso | Resultado |
| --- | --- | --- | --- | --- | --- |
| `statement.csv` | motor · planilla | 6 | UYU 45.542,29 · USD −113,20 | no imprime | cierra por cobertura |
| `statement.xlsx` | motor · planilla | 6 | UYU 45.542,29 · USD −113,20 | no imprime | cierra por cobertura |
| `statement.digital.pdf` | motor · PDF | 6 | UYU 45.542,29 · USD −113,20 | no imprime | cierra por cobertura |
| `statement.scan.png` | visión | 0 | — | — | no escribe |
| `0285232.pdf` (Itaú Visa) | motor · PDF | 53 | pesos y dólares | saldo contado impreso, en ambas monedas | cierra; el recargo del encabezado queda como diferencia explicada |
| `Detalle_Movimiento_Cuenta.pdf` (BROU) | motor · PDF | 41 | pesos | no imprime | cierra por cobertura; 36 débitos y 5 créditos |
| OCA 13.49.52 y 13.49.53 (JPEG) | visión | 0 | — | — | no escribe; queda para visión |

Los importes de la prueba salen del resumen impreso y de la suma que la prueba calcula en Node sobre las filas del libro. La prueba afirma además: ninguna fila del `Importe origen`, ninguna fila `PAGOS` o `SALDO DEL ESTADO`, las 4 filas `REDUC. IVA LEY 17934` presentes, la fila de resumen y la fila oculta del libro fuera, y el panel de la ingesta mostrando la misma conciliación.

`npx tsc --noEmit`: único hallazgo, el preexistente `e2e-aurora/attachment-privacy.spec.ts(79,30)` que busca `/src/app/vault.js`.

## Defectos que encontró la verificación

1. La diferencia declarada devolvía lista vacía: el recargo caía dentro del rango de la columna de dólares. Ahora la validación es por número impreso del encabezado, acotada al bloque anterior a la primera fila.
2. El renglón impreso que detalla la reducción de IVA se importaba como movimiento de −609,42. El perfil vuelve a excluir ese renglón; las 4 filas `REDUC. IVA` sí son movimientos.
3. Las filas del motor no tenían cuenta legible y el contrato las rechazaba. La planilla pasa el nombre del archivo; cada perfil declara el patrón de su cuenta; el PDF cae al nombre del archivo.
4. El camino determinista no traía recibo y la compuerta rechazaba el lote completo. El motor calcula primero.
5. Las filas de planilla no tenían rango inspeccionado declarado.
6. La cuarta página del PDF de Itaú (sólo el total) quedaba sin recuento y el archivo no cerraba. El motor declara 0 movimientos en toda página que leyó.
7. La fila oculta del XLSX se importaba: SheetJS de la edición comunitaria no expone `hidden`. El decodificador lee la marca del XML.
8. El motor forzaba `debit` en los importes sin signo y cambiaba el signo de las filas positivas.
9. La prueba accionaba el libro antes de que terminara el arranque; el arranque reemplazaba el libro. Ahora espera `AV.ready`.

## Segunda pasada — el camino del modelo vuelve a estar vivo

Se registraron las herramientas que la pausa había retirado, con el contrato nuevo y sin la escalera vieja de `stage`/`extract_id`:

| Herramienta | Qué hace |
| --- | --- |
| `inspect_ledger` | Suma la rama de archivos: `kind file` con `file_id`, una página o una hoja por vez, con `sources` hasta seis en un lote. Sigue leyendo el libro con `rows`, `screen`, `groups` y `category`. |
| `compute_totals` | La única calculadora. Devuelve la suma por moneda, el total impreso, la diferencia y el `totals_receipt`. |
| `import_statement` | Escribe filas verificadas. Con `movements` vacío el motor lee solo un documento con texto digital. Con filas, la herramienta pide el recibo a la calculadora y después escribe: el modelo nunca suma. |
| `categorize_movements` | Categorías por lote, atadas a los `row_ids` que devolvió el import. |

Reglas del camino del modelo, en el código y en las instrucciones:

- El recibo cubre las filas. Un llamado sin filas nuevas sólo corrige recuentos o cierra: no escribe nada y no necesita recibo.
- Una fila por página: la conversación conserva la imagen de la página cuyo recuento no coincide y difiere la lectura siguiente hasta que cierre.
- La autorización viaja con el turno: `fileIds` y los descriptores de los adjuntos. `attachmentMode` se enciende cuando el turno trae adjuntos.
- El agente conserva la autorización de escritura por adjunto: importar y categorizar lo recién importado no piden otra confirmación. Lo demás sigue detrás de la compuerta visible.

## Defectos que encontró la segunda pasada

1. La primera carga real no reemplazaba el extracto de demostración: quedaban las 3.733 filas de mentira junto a las reales. Ahora la primera carga verificada vacía la demostración y el libro deja de anunciarse como tal.
2. La fuente que muestra la app quedaba con el nombre del primer archivo de una selección múltiple. Ahora cada carga aceptada actualiza el nombre.
3. Un archivo de más de 500 filas no entraba: el motor escribía todo en un lote y el tope de lote lo rechazaba. Ahora el motor escribe por lotes de 500 y cierra con el último.
4. Una página con recuento declarado que no coincidía liberaba su imagen, y el modelo ya no podía corregir el recuento mirando la página. Ahora la imagen queda hasta que el recuento cierre.
5. Un PDF con la moneda en el título («Extracto de cuenta UYU») no declaraba moneda y ninguna fila se reconocía: 20 páginas caían a visión. El título ahora declara la moneda de la página.
6. El helper de texto comparable estaba escrito cuatro veces; la auditoría de duplicación lo marcó y ahora hay uno solo, `src/util/text.js`.

## Verificación de la segunda pasada

| Suite | Resultado |
| --- | --- |
| `ingesta-verificable.spec.ts` (corpus y los 4 documentos del cliente) | 6 de 6 |
| `ingest.spec.ts` (las cinco puertas y todos los formatos) | 16 de 16 |
| `vision-ingestion.spec.ts` (imagen, PDF escaneado, recuentos, idempotencia) | 13 de 13 |
| `ingestion-page-counts.spec.ts` | 4 de 4 |
| `integrity.spec.ts` (fidelidad y auditoría de duplicación) | 13 de 13 |
| `npm run audit` | sin hallazgos |
| Suite completa (`playwright.aurora.config.ts`) | **336 en verde, 51 en rojo, 32 salteadas** |

Dos pruebas se ajustaron a la verdad del libro, no al revés: el libro ordena por fecha descendente, así que la comparación de dos filas no depende del orden de inserción; y una carga de 915 filas se acepta por lotes, así que el total aceptado se suma sobre los lotes en lugar de leerse del último. La prueba del viejo camino de texto pegado (`stage preview` + `mapping`) se borró: esa capacidad ya no existe y el archivo adjunto la reemplaza.

## Lo que falta, con su causa

Las 51 pruebas en rojo escriben el contrato viejo del camino del modelo: `stage preview` con `extract_id`, `records` acumulados por página y `mapping` explícito. El contrato nuevo no tiene esa escalera, así que cada prueba necesita su migración a `file_id` + `movements` + `page_counts` + `complete_file`, o su borrado cuando afirma una capacidad retirada.

| Archivo | Pruebas | Qué afirma hoy |
| --- | --- | --- |
| `agentmind.spec.ts` | 11 | La escalera de etapas, el catálogo viejo y las instrucciones viejas |
| `document-recovery.spec.ts` | 13 | `extract_id`, `records`, mapeo manual y recuperación |
| `document-generalization.spec.ts` | 3 | Mapeo manual sobre columnas nombradas |
| `first-pass-fixtures.spec.ts` | 8 | Adjuntos por `extract_id` y páginas acumuladas |
| `chat-upgrades.spec.ts` | 4 | Preview y commit por `extract_id` |
| `profile-memory.spec.ts` | 5 | Memoria del cliente y turnos detenidos |
| `attachment-drop.spec.ts`, `attachment-privacy.spec.ts`, `chatdesk.spec.ts` | 4 | Varias selecciones y privacidad de los bytes |
| `frontend-audit.spec.ts`, `aurora.spec.ts`, `chat.spec.ts`, `ledger-tools.spec.ts` | 4 | El registro sin herramientas de ingesta y el aviso de capacidad pausada |

Ninguna de las 51 toca la aritmética ni la compuerta de conciliación: las 22 pruebas de ingesta, visión y recuentos, y las 6 del corpus y los documentos del cliente, están en verde.

## Tercera pasada — el turno real del cliente

La persona adjuntó los cuatro documentos en la ventana instalada y el agente contestó que la carga quedó incompleta. El libro quedó vacío. Se reprodujo ese mismo turno contra el host real y el modelo real, con los cuatro archivos originales y sin texto de la persona.

**Instrumento.** `deno task verify:documents --synthetic --live --grep "four authorized original attachments"` levanta el host de verdad en un perfil aislado y manda los cuatro adjuntos con `AV.chat.send({files})`, en un solo turno. El arnés ahora copia la sesión guardada al perfil aislado: sin eso el host no tiene con quién hablar y la prueba se saltea sola.

**Lo que estaba roto, medido en la traza del proveedor.**

1. Una página visual pendiente bloqueaba toda lectura e importación posterior. Con cuatro adjuntos la carga se trababa en la primera imagen: los tres archivos siguientes nunca llegaban al libro, ni siquiera los dos PDF con texto digital que el motor lee exactos. Ahora una imagen por respuesta no bloquea a los demás archivos. El candado quedó donde importa: la página siguiente del mismo archivo espera a que su conteo cierre.
2. El guardián de «sin avance» contaba sólo el estado del libro y mataba el turno a las tres respuestas. El modelo estaba leyendo la primera página, así que el turno moría a los cuarenta segundos con el libro vacío. Ahora una respuesta que ejecutó una herramienta con éxito cuenta como avance.
3. `page-not-found` estaba en la lista de fallos terminales. Un pedido de una página que no existe marcaba el archivo entero como fallado y sus movimientos nunca entraban. Ahora es un pedido equivocado que se corrige, con la cantidad de páginas en el mensaje.
4. El lote `sources` que la herramienta publica en su esquema era rechazado con `read-one-source-at-a-time`. Ahora el lote corre entero y sólo la primera fuente visual viaja como imagen.
5. El mensaje de carga incompleta afirmaba que había movimientos confirmados en el Registro aunque el libro estuviera vacío. Ahora cuenta lo que de verdad se guardó.
6. Un PDF con texto digital se leía página por página como imagen. Ahora la lectura dice que el motor ya reconoce la tabla y que corresponde llamar a `import_statement` sin movimientos.

**Resultado del turno, con los cuatro documentos originales.**

| Documento | Filas | Estado |
| --- | --- | --- |
| Itaú Visa `0285232.pdf` | 53 | cerrado, con sus totales impresos |
| BROU `Detalle_Movimiento_Cuenta.pdf` | 41 | cerrado, 36 débitos y 5 créditos |
| OCA septiembre `...13.49.52.jpeg` | 17 de 22 leídas | cerrado por visión |
| OCA julio `...13.49.53.jpeg` | 14 de 15 leídas | cerrado por visión |

Un solo turno, cuatro archivos, 125 movimientos, sin una sola confirmación intermedia y con procedencia exacta en cada fila: nombre, huella SHA-256, página y fila de origen.

**El límite que queda, dicho sin adorno.** Los dos PDF con texto digital cierran exactos porque los lee el motor. Las dos imágenes las lee el modelo: la compuerta verifica que la suma coincida con el total que el propio modelo declara, y el estado OCA imprime su «Total a pagar», pero si el modelo no transcribe una fila y declara un total acorde, el motor no tiene con qué desmentirlo. Para una imagen, el motor no puede contar filas que no ve.

## Cómo se corre la verificación viva

```
AV_WEBKIT_EXECUTABLE="$HOME/.local/share/av-wk/webkit-launcher.sh" \
  deno task verify:documents --synthetic --live --grep "four authorized original attachments"
```

Levanta el host real (`deno task app`) con `AV_DATA_PROFILE` aislado —el libro de la persona no se toca— y manda los cuatro adjuntos originales en un solo turno contra el modelo real. El arnés no copia la sesión: la comparte con la app para que el refresco de credenciales se escriba donde la app lo lee y el bloqueo de sesión coordine a los dos procesos.

Límite del arnés: necesita un token vigente en disco. Un proceso sin sesión de escritorio no puede descifrar el blob de credenciales, así que no refresca por su cuenta. Con el token vencido la app contesta `no-provider` y la prueba falla en tres segundos; se corre después de que la app renueve su sesión.

**Resultado de la suite tras esta pasada.** `ingesta-verificable`, `ingest`, `vision-ingestion`, `ingestion-page-counts` e `integrity`: 52 de 52 en verde.

## Cuarta pasada — la superficie de la carga

**La carga ahora se ve como una sola cosa.** Antes cada archivo abría su propia burbuja y la conversación quedaba con una lista de estados sueltos («Leyendo extracto 1 de 4», «Extracto 2 de 4 · 97 movimientos agregados», …). Ahora hay un solo mensaje con la barra adentro, el avance por etapa y el recuento «1 de 4» a la derecha. Cuando llega la respuesta final, ese mensaje se retira: la persona ve la carga y después el resumen, nunca los dos.

La barra se mueve con una transición larga, así que no salta de una etapa a la siguiente, y adentro corre un brillo propio que no depende del ancho. El avance no retrocede: una etapa que llega fuera de orden no empuja la barra hacia atrás. Con `prefers-reduced-motion` no hay transición ni brillo.

La prueba mira la pantalla real: emite los mismos eventos que el agente emite durante una carga (`AV.test.progress`, sólo con `av_test=1`) y mide el ancho, el `aria-valuenow`, la transición y la animación. Captura en `capturas/14-carga-un-mensaje-con-barra.png`.

**La selección por período estaba rota.** El diálogo contestaba «No pude aplicar ese período» con el libro cargado. La causa: la carga nueva nunca marcaba `TX.loaded`, y esa marca la ponía sólo el camino viejo. La app seguía creyendo que no había extracto, así que el encabezado decía «sin extracto» y el período se rechazaba con `no-extract`. Ahora la escritura verificada marca el libro como cargado.

**Verificación de esta pasada.** `ingesta-verificable` 7 de 7 (incluye «después de cargar, la app sabe que hay extracto y el período se aplica»), `load-progress` 3 de 3, y las suites de ingesta, visión, recuentos e integridad: 49 en verde.

## Límites que quedan

- Los dos resúmenes OCA en imagen se leen por visión. Está probado con el modelo real y con los archivos originales: entran al libro, con procedencia exacta, y quedan cortos en filas (17 de 22 y 14 de 15). El motor no puede contar filas que no ve, así que la compuerta sólo puede exigir que la suma coincida con el total que el propio modelo declara.
- La migración de las 51 pruebas del contrato viejo no se hizo. Es trabajo mecánico y sin riesgo para la aritmética, pero necesita su propia corrida.
- Las pruebas de `background` contra el proveedor real siguen fuera de esta suite: `gpt6-luna` necesita clave y aquí sólo hay OAuth.
