# Ingesta verificable: cálculo obligatorio y compuerta de conciliación

## Resultado buscado

Una persona adjunta un extracto. Aurora lo lee, calcula con herramientas propias, concilia las filas contra los totales impresos en el documento, escribe los movimientos correctos y deja el archivo abierto cuando algo no cierra. La persona revisa y corrige después.

El libro nunca recibe una fila que el motor no pueda reconstruir desde la fuente.

## Hechos fijos, medidos en esta sesión

- El modelo lee filas bien y calcula mal. En ocho corridas reales, siete no reconstruyeron el total impreso.
- El PDF nacido digital tiene capa de texto. La lectura determinista es exacta y cuesta milisegundos.
- La imagen y el escaneo necesitan visión. Es la única ruta disponible dentro de la página, y no es fiable sola.
- Los cuatro documentos del cliente concilian de forma exacta cuando las filas se leen bien. La auditoría manual lo confirmó total por total. Los importes de esos documentos no se copian al repositorio.
- La tarjeta Itaú imprime tres columnas de importe: `Importe origen`, `Importe $` e `Importe U$S`. La primera repite el mismo cargo en su moneda original. Sumarla duplica o triplica el gasto.
- Los estados OCA imprimen una fila `Su Pago` que cancela el saldo anterior, y filas sin fecha para seguro, intereses y redondeo.
- El total impreso en dólares del Itaú incluye un recargo del encabezado que no tiene fila propia.

## Prueba de aceptación

Perfil limpio, documentos cargados por la interfaz real, con Playwright accionando la app.

**Corpus sintético** (CSV, XLSX, PDF digital, imagen): seis filas exactas, resumen excluido, fila oculta excluida, totales UYU 45.542,29 y USD −113,20.

**Los cuatro documentos del cliente**, desde la carpeta de WhatsApp:

| Documento | Resultado exigido |
| --- | --- |
| Itaú Visa | La suma del libro coincide con el saldo contado impreso en las dos monedas. El recargo del encabezado queda declarado como diferencia explicada |
| BROU cuenta | 36 débitos y 5 créditos. Cierra por cobertura, porque el resumen no imprime totales |
| OCA septiembre | Cierra contra el «Total a pagar» impreso, en pesos y en dólares |
| OCA julio | Cierra contra el total impreso |

En todos: ninguna fila de una columna de moneda equivalente, ninguna fila de resumen, ningún pago de saldo anterior contado como gasto, y procedencia por página y fila en cada movimiento.

## Fuera de alcance

- MinerU, Docling, PaddleOCR-VL y Tesseract: no corren dentro de la página.
- Servicios OCR de terceros: envían el documento afuera.
- Escritura en el libro real de la persona.
- Editor de perfiles de banco dentro de la aplicación.

## Decisiones

1. **El modelo no suma.** `compute_totals` es la única vía de cálculo y devuelve un recibo con la huella de las filas que sumó.
2. **`import_statement` exige el recibo.** Sin recibo, la llamada se rechaza. El recibo cubre las filas exactas, así que no se puede reutilizar para otro conjunto.
3. **La compuerta compara la suma del motor contra el total impreso.** Cada diferencia necesita una explicación declarada. Sin explicación, el lote no se escribe.
4. **El perfil de columnas es dato, no código.** Una firma de encabezado elige el mapa de columnas.
5. **La ruta se elige por archivo y se informa.** La superficie dice qué ruta se usó y por qué.
6. **El archivo se cierra solo cuando todo cierra.** Una diferencia sin explicar deja el archivo abierto y visible.

## Rebanada mínima, en orden de construcción

1. Perfiles de columna por banco y extractor nativo de PDF que los aplique.
2. `compute_totals` con recibo, y la exigencia del recibo en `import_statement`.
3. Compuerta de conciliación en la escritura.
4. Registro de las dos herramientas y autorización del import por adjunto.
5. Superficie: ruta elegida, totales, diferencia y estado por archivo.
6. API de test y dos suites de Playwright.

## El corte

No se construye: detección automática de banco por aprendizaje, edición de perfiles en la interfaz, reintento multi-modelo, OCR local, ni una segunda pasada de categorización.

## Ajustes confirmados durante la ejecución

Los siguientes puntos no estaban en el plan y la verificación los impuso. El detalle está en [execution/ingesta-verificable.md](../execution/ingesta-verificable.md).

1. **El motor calcula primero, también en su propio camino.** `ingestDeterministic` llama a `computeTotals` y usa ese recibo. No hay camino que escriba sin cálculo.
2. **El total impreso manda.** Lo que el modelo declare en `printed_totals` sólo se acepta si coincide con el del documento. Si no coincide, la llamada se rechaza.
3. **La diferencia se valida contra un número impreso del encabezado**, no contra un rango de columna. Así entra el recargo por consumos en el exterior de Itaú.
4. **El motor no inventa el sentido.** Una columna con signo impreso en algún renglón tiene signo; el renglón sin signo es positivo. Una columna de valores absolutos no dice el sentido, y esa fila se rechaza.
5. **La cuenta sale del documento y, si no está, del nombre del archivo.** Nunca se inventa.
6. **Las filas ocultas de una planilla no son movimientos.** El decodificador lee la marca `hidden` del XML del libro y las vacía sin mover su número de fila.
7. **La categoría no frena la carga.** Las filas del motor entran sin categoría y quedan marcadas para revisión.
8. **El cierre es del documento, no de la copia.** El recibo de completado se guarda por huella del archivo.
