# Rehacer de cero los tres tools de ingestión

## Objetivo y regla de trabajo

Una persona adjunta uno o varios extractos válidos, sin prosa. Aurora lee todos los archivos, incorpora cada movimiento real al libro, decide categorías de texto libre, identifica la cuenta y permite analizar los datos en el mismo turno. No necesita instrucciones adicionales. El implementador de este plan es **un subagente GPT-6-Luna**; el agente coordinador no implementa estos cambios.

El rediseño reemplaza por completo el flujo interno de `import_statement`, `inspect_ledger` y `categorize_movements`. Se pueden conservar esos nombres públicos para compatibilidad con chat/UI, pero no reutilizar la máquina de estados de `extract_id`, las validaciones de «recuperación» ni el clasificador automático de categorías como autoridad. Mantener los decodificadores locales PDF.js/SheetJS y la bóveda/libro si funcionan; rehacer la orquestación y los contratos de tools desde cero.

## Contrato 1 — `inspect_ledger`: evidencia de origen, sólo lectura

- Un pedido por `file_id` devuelve manifiesto exacto: nombre, hash, formato, páginas/hojas (incluye nombres de hojas), estado de lectura, rango disponible y moneda/cuenta detectadas **como pistas**, nunca como hechos confirmados.
- CSV/TXT/Excel: exponer filas con índices estables, encabezados, celdas crudas, muestras paginadas y mapa sugerido. No inventar `category` ni escribir en el libro.
- PDF nacido digital: exponer texto original PDF.js, página, coordenadas/celdas y selección de método; no enviar imagen si la geometría produce candidatos confiables. Si no hay texto/estructura suficiente o el diseño queda ambiguo, entregar esa página a visión. JPEG/PNG y PDF escaneado: entregar la imagen a visión. No OCR local.
- Una página/hoja se entrega una sola vez por lote de lectura; el modelo puede pedir más. Las referencias de origen son estables y no dependen de citas literales frágiles. El tool no debe exigir que el modelo copie IDs de cada línea.
- Los errores distinguen archivo ilegible, sin movimientos, formato no soportado y página inexistente. No exponer trazas ni mensajes de validación masivos al usuario.

## Contrato 2 — `import_statement`: escritura simple, incremental e idempotente

- Recibe `file_id`, movimientos en lotes y `complete_file` cuando el agente ya revisó todas las páginas/hojas. Cuando hay varios adjuntos, acepta `statements:[{file_id,movements,complete_file}]` para escribir todos en una sola llamada, conservando identidad y procedencia independientes. Para CSV/TXT/Excel y tablas PDF nativas, el modelo envía la ubicación de una fila visible y **categoría libre**; Aurora resuelve fecha, descripción, importe, moneda y cuenta directamente desde celdas/texto fuente, evitando que el modelo reescriba valores. Si el perfil tabular es ambiguo o no se puede verificar, se rechaza la fila para resolverla con un mapeo explícito. Para imports sin signo, la dirección requiere decisión respaldada por evidencia del modelo.
- Para fotos, PNG/JPEG y PDF escaneados, el modelo sigue transcribiendo fecha, descripción, importe, moneda, cuenta y ubicación visibles, con categoría libre. Para PDF digital se usa texto nativo con coordenadas; sólo valores inequívocos de fuente se pueden resolver directamente. Una nota puede justificar inferencias visibles como la fecha de cierre de un cargo sin fecha.
- El archivo adjunto ya autoriza append. Guardar inmediatamente las filas válidas de cada lote y devolver `accepted`, IDs estables, `rejected` con motivos breves por fila y cobertura pendiente. Una fila inválida no cancela las demás. Nunca afirmar `complete:true` si faltan páginas/lotes/filas rechazadas sin resolver.
- Idempotencia por identidad de archivo + ubicación + ocurrencia, preservando dos movimientos iguales que realmente aparezcan dos veces. Reintentar el mismo lote no agrega duplicados. Una escritura para `f2` jamás puede atribuir filas a `f1`.
- Validación estructural: fecha real, moneda explícita, importe finito, signo y cuenta; no usar conciliación de saldo, conteos regex ni coincidencia textual exacta como veto. En tablas, no aceptar transcripciones libres sin respaldo: perfil ambiguo, moneda inferida sólo por `$`, cita CSV rota o fila fuera de lectura se rechazan. La fuente y el modelo determinan qué cifra es el importe **contabilizado**; «importe origen», saldos, totales y ofertas de financiación no son movimientos adicionales.
- Una línea con dos importes contabilizados en monedas distintas puede producir dos filas; un importe de origen más su conversión produce una. Conservar la procedencia en cada fila, sin guardar bytes del documento después de cargarla.
- La carga de CSV/Excel tampoco usa `classify()` para cerrar categorías por el modelo. El parser propone estructura y valores; el agente decide los tags antes de escribir. Si la categoría propuesta es un índice, «Otros» o vacía, el recibo indica esa fila como pendiente de categoría y no declara trabajo completo.
- Evitar una vista previa seguida de commit redundante para documentos ya interpretados. El resultado resumido del tool debe permitir continuar con el siguiente archivo sin otra consulta del libro.

## Contrato 3 — `categorize_movements`: tags libres y corrección masiva

- Las filas nuevas llegan normalmente categorizadas en `import_statement`; esta herramienta queda para completar pendientes o recategorizar en bloque por IDs reales. Nunca ejecutar una segunda pasada obligatoria si todas las filas entraron con categoría útil.
- Aceptar asignaciones agrupadas `{category, row_ids}`; la categoría es texto libre del modelo, no un enum ni una lista hardcodeada. Las categorías existentes sirven como vocabulario/pista, no como límite.
- Aplicar cambios de forma verificable: devolver IDs actualizados, IDs inexistentes y motivos breves. No marcar una fila como categorizada basándose sólo en una respuesta del tool: comprobar el valor real guardado en el libro.
- No usar `Otros`, índices numéricos ni nombres de estado como resultado automático; ante concepto ambiguo elegir una clase funcional respaldada por evidencia. No alterar fecha, moneda ni importe.

## Orquestación del agente

1. Adjuntos sin texto significan «leer, cargar, categorizar y analizar»; inspeccionar manifiestos en paralelo y procesar cada archivo con identidad explícita.
2. Leer páginas/hojas en lotes, interpretar filas, y enviar todos los grupos pendientes de hasta seis archivos en una sola llamada a `import_statement`. Las páginas de resumen se cierran como revisadas sin inventar movimientos.
3. Informar progreso usando recibos persistidos del libro, no sets de IDs mantenidos sólo en memoria del turno. No buscar preferencias en memoria por rutina durante una importación.
4. Cortar repeticiones sin progreso. Conservar filas ya guardadas y marcar el archivo parcial de forma honesta; jamás informar éxito por haber producido un mensaje final.
5. Tras el último lote, responder con cantidades por archivo/cuenta/moneda y un primer análisis calculado por la app. Las trazas técnicas quedan sólo para el agente/desarrollador.

## Implementación y migración

- Reemplazar la implementación detrás de los tres tools y adaptar `agent.js`/registro/UI sólo donde lo exija el nuevo contrato. Los viejos `document-recovery.js`/`statement-pipeline.js` pueden eliminarse o quedar sin uso tras retirar sus dependencias; no crear un wrapper que perpetúe la lógica vieja.
- Mantener compatibilidad de lectura con movimientos existentes y su bóveda. Campos de procedencia nuevos son opcionales para filas antiguas. Preservar el modelo de app `gpt-6-luna` y el proxy Deno del token; no tocar datos reales del cliente ni introducir claves en el repo.
- El cambio debe ser revisable por módulos pequeños y pruebas, sin mezclar cambios cosméticos.

## Aceptación obligatoria

- Tests de contrato de los tres tools: CSV/TSV/TXT, XLSX/XLS/ODS, PDF digital, PDF escaneado, JPEG/PNG, PDF con importe de origen + contabilizado, dos monedas en una misma fila, seguros sin fecha, páginas sólo de financiación, duplicados reales y reintentos idempotentes.
- Prueba **real con el modelo**: enviar archivos solamente, cero prosa y cero steering. Verificar filas, signos, monedas, cuentas, categorías y procedencia contra un oráculo independiente; no basta contar llamadas de tools ni obtener `ok:true`.
- En el conjunto real disponible: Itaú Visa 55 movimientos (51 líneas fechadas, dos abonos monetarios en una línea y dos cargos de seguro sin fecha), BROU 41, imágenes OCA 22 y 15; total esperado **133**, sujeto a comprobación exacta de cada valor. Los originales son sólo lectura.
- Fixtures diversos: tres años sintéticos, diez emisores con formatos distintos y casos de archivos corruptos, vacíos y fotos no financieras. Los negativos deben fallar claramente sin bloquear otros adjuntos.
- Medir turnos, segundos, tool calls y ausencia de ciclos para cada lote, además de correctitud. Ejecutar categorías de prueba en procesos/perfiles limpios y en paralelo cuando sea posible. Green significa primera subida completa y exacta; si falla, registrar el caso y seguir iterando.
