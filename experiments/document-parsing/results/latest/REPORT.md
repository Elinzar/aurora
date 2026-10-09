# Informe del benchmark de parseo documental

Fecha de esta corrida: 2026-10-09.

## Método

El benchmark tiene dos corpus y cada uno responde una pregunta distinta.

El **corpus sintético** contiene seis movimientos, dos monedas, un resumen que no representa un movimiento y una fila oculta. Suma UYU 45.542,29 y USD −113,20. Este corpus valida el harness: si un brazo no obtiene 6/6 sobre el PDF digital o el CSV, el harness está roto.

Los **documentos reales autorizados** son cuatro: un estado de tarjeta Itaú en PDF digital de cuatro páginas, un detalle de movimientos de cuenta en PDF digital de dos páginas, y dos estados de tarjeta OCA en imagen JPEG. Cada fila se auditó a mano contra la página. Cada total impreso se reconstruyó desde las filas. Este corpus decide qué herramienta sirve.

El scorer sintético exige coincidencia exacta de fecha, descripción, importe con signo y moneda. El scorer de documentos reales mide recuperación de la cadena impresa de cada importe y de cada fecha, porque las herramientas OCR no emiten filas.

El brazo `gpt6-luna-oauth-scan` usa el token de la sesión guardada, no `OPENAI_API_KEY`. La petición replica `src/agent/sdk/providers.js`. El adaptador lee el token y no lo imprime nunca.

## Resultados sintéticos

| Brazo | Filas | Exactas | Precisión | Recall | Tiempo |
| --- | ---: | ---: | ---: | ---: | ---: |
| Poppler sobre PDF digital | 6 | 6 | 100 % | 100 % | 0,037 s |
| pdfplumber sobre PDF digital | 6 | 6 | 100 % | 100 % | 0,178 s |
| Docling y RapidOCR sobre PDF digital | 6 | 6 | 100 % | 100 % | 5,746 s |
| SheetJS CE sobre CSV | 6 | 6 | 100 % | 100 % | 0,076 s |
| SheetJS CE sobre XLSX | 6 | 6 | 100 % | 100 % | 0,082 s |
| GPT-6 Luna por OAuth sobre imagen | 6 | 6 | 100 % | 100 % | 9,280 s |
| PaddleOCR-VL 1.6 sobre imagen | 6 | 5 | 83,3 % | 83,3 % | 259,436 s |
| Docling y RapidOCR sobre imagen | 6 | 4 | 66,7 % | 66,7 % | 6,829 s |
| Docling y RapidOCR sobre PDF escaneado | 3 | 1 | 33,3 % | 16,7 % | 6,263 s |
| Camelot sobre PDF digital | 0 | 0 | 0 % | 0 % | 1,303 s |
| OCRmyPDF y Tesseract sobre PDF escaneado | 0 | 0 | 0 % | 0 % | 1,177 s |
| Poppler sobre PDF escaneado | 0 | 0 | 0 % | 0 % | 0,037 s |
| Tesseract 5.5.3 en español sobre imagen limpia | 0 | 0 | 0 % | 0 % | 0,532 s |
| Tesseract 5.5.3 en español sobre imagen degradada | 0 | 0 | 0 % | 0 % | 0,931 s |
| PP-OCRv6 en español | Falló | — | — | — | 4,769 s |
| PP-StructureV3 | Falló | — | — | — | 12,065 s |
| GPT-6 Luna por `OPENAI_API_KEY` | Bloqueado | — | — | — | 0,038 s |

Tesseract 5.5.3 ahora tiene el modelo español de `tessdata_best`. El modelo no corrige el defecto que importa: la lectura pierde los separadores numéricos. Sobre la imagen limpia devuelve `123456` donde la página dice `1.234,56`, y `2078` donde dice `2026`. Una fecha y un importe equivocados con aspecto válido son peores que un error visible.

Camelot no encontró ninguna tabla: el PDF sintético no tiene líneas y el modo `stream` no las infiere.

## Resultados sobre documentos reales

Cuatro documentos, tres familias de formato. La tabla mide recuperación de los importes impresos y de las fechas impresas.

| Documento | Brazo | Importes | Fechas | Tiempo |
| --- | --- | ---: | ---: | ---: |
| Itaú, PDF digital | Poppler `-layout` | 100 % | según formato | 0,020 s |
| Itaú, PDF digital | pdfplumber | 100 % | según formato | 0,310 s |
| Itaú, PDF digital | Docling | 100 % | según formato | 18,425 s |
| Itaú, PDF digital | Tesseract en español | 72,3 % | según formato | 10,909 s |
| BROU, PDF digital | Poppler `-layout` | 100 % | 100 % | 0,020 s |
| BROU, PDF digital | pdfplumber | 100 % | 100 % | 0,145 s |
| BROU, PDF digital | Tesseract en español | 100 % | 100 % | 4,476 s |
| BROU, PDF digital | Docling | 100 % | 100 % | 14,805 s |
| BROU, PDF digital | Camelot | 90,5 % | 95,1 % | 0,524 s |
| OCA septiembre, JPEG | Tesseract en español | 96,3 % | 27,3 % | 1,713 s |
| OCA julio, JPEG | Tesseract en español | 90,0 % | 18,2 % | 1,493 s |

### Qué hace cada brazo con la estructura

El estado de tarjeta Itaú tiene tres columnas de importe: `Importe origen`, `Importe $` e `Importe U$S`. La columna `Importe origen` repite el mismo consumo en su moneda original. Un lector que trate las tres columnas como movimientos suma el mismo cargo dos o tres veces.

- Docling reconstruye la tabla de la página 1 con las tres columnas separadas y correctas: 38 filas por 6 columnas. En la página 2 no detecta la tabla de movimientos. Además arrastra texto de una descripción hacia la fila siguiente: `TOQUE` de la fila anterior aparece en la celda de `NETFLIX.COM`.
- Poppler `-layout` conserva las columnas por posición de carácter. Un recorte determinista por posición reconstruye las 52 filas y los totales exactos.
- pdfplumber recupera todo el texto y ninguna tabla: `extract_tables` devuelve cero tablas en las cuatro páginas.
- Tesseract en español pierde el 27,7 % de los importes del Itaú. Recupera los dígitos del BROU, pero deja los débitos y los créditos en la misma línea, sin columna.
- Docling sobre las imágenes JPEG no emite nada en Markdown: devuelve cuatro marcadores `<!-- image -->`. El texto sí existe: 140 ítems en el JSON, dentro de grupos de imagen. El export a Markdown descarta el texto que Docling guarda bajo una imagen.

### Conciliación

La conciliación decide la utilidad de una herramienta. Cada total impreso se reconstruyó desde las filas del documento.

| Documento | Comprobación | Resultado |
| --- | --- | --- |
| Itaú, tarjeta | Suma de la columna pesos igual al saldo contado impreso | Exacta |
| Itaú, tarjeta | Suma de la columna dólares igual al saldo contado impreso | Faltan 58,94. La diferencia es exactamente el `Recargo por consumos en el exterior (IVA inc.)` del encabezado |
| Itaú, tarjeta | Fila `PAGOS` contra el saldo del estado anterior | Cancela en las dos monedas |
| Itaú, tarjeta | Suma de las cuatro filas `REDUC. IVA LEY 17934` contra la nota impresa del mes | Exacta |
| BROU, cuenta | Débitos y créditos contra el listado | 36 débitos y 5 créditos, sin diferencias |
| OCA septiembre | Compras menos el ajuste de seguro igual a `Total compras tarjeta 32` | Exacta |
| OCA septiembre | Compras del mes más redondeo igual a `Total a pagar` | Exacta en las dos monedas |
| OCA septiembre | `Pago Total en $` contra el pago registrado en la cuenta BROU | Coincide en fecha y en importe, con la cotización impresa del encabezado |
| OCA julio | Compras igual a `Total compras tarjeta 32`; más seguro y redondeo igual a `Total a pagar` | Exacta |
| OCA julio | Fila `Su Pago` contra el saldo anterior | Cancela |

## Visión de GPT-6 Luna por OAuth

Ocho corridas sobre los cuatro documentos reales, con dos consignas: genérica y guiada. La consigna guiada nombra las columnas, la convención de signo y las filas que no son movimientos.

| Documento | Consigna | Filas devueltas | Coincidencias exactas | Suma contra el total impreso |
| --- | --- | ---: | ---: | --- |
| BROU | Genérica | 41 | 41 | Correcta |
| BROU | Guiada | 36 | 36 | Faltan los 5 créditos |
| Itaú | Genérica | 58 | 49 | Suma también la columna de moneda original |
| Itaú | Guiada | 53 | 52 | Faltan 609,42 en pesos y el seguro en dólares |
| OCA septiembre | Genérica | 20 | 19 | No concilia |
| OCA septiembre | Guiada | 18 | 16 | No concilia |
| OCA julio | Genérica | 15 | 14 | Devuelve la diferencia contra el saldo anterior, no el gasto |
| OCA julio | Guiada | 12 | 12 | Clasifica dos consumos como pago por la palabra `Pago` |

La lectura fila por fila es buena. La aritmética no lo es: siete de las ocho corridas no reconstruyen el total impreso. Los tres defectos observados son el doble conteo de una columna de moneda equivalente, la pérdida de filas de crédito o de reducción, y la clasificación de un consumo como pago por su descripción.

Luna acierta 6/6 sobre la imagen sintética limpia en 9,28 s. La imagen sintética no tiene columnas equivalentes, ni saldo anterior, ni reducciones, ni filas sin fecha.

## Herramientas evaluadas en 2026 y no instaladas

| Herramienta | Estado | Motivo de no instalarla aquí |
| --- | --- | --- |
| MinerU 4.0 | Open source, CPU o GPU | Requiere el backend `pipeline` en CPU y un VLM en llama.cpp Vulkan. Instalación de varios GB |
| Chandra OCR 2 | Pesos solo para investigación | La licencia de los pesos impide el uso comercial |
| olmOCR 2 | Apache-2.0 | Requiere GPU para un VLM de 7B |
| dots.OCR | Open source | Requiere GPU |
| RolmOCR | Open source, orientado a finanzas | Fine-tune de Qwen2.5-VL-7B. Requiere GPU |
| Marker | Código GPL-3.0, pesos OpenRail-M | Requiere GPU para `surya` |
| Azure Document Intelligence `prebuilt-bankStatement.us` | Servicio | Solo estados de EE. UU. Envía el documento a un tercero |
| Google Document AI Bank Statement Parser | Servicio | Envía el documento a un tercero |
| Mistral OCR | Servicio | Envía el documento a un tercero |
| LightOnOCR 1B | Apache-2.0 | Candidato local viable en CPU. No evaluado en esta corrida |
| `bankstatementparser`, `statement-normalizer`, `statementkit` | Bibliotecas | Parsean CAMT, PAIN.001, OFX/QFX, MT940 y CSV. No parsean los formatos de este corpus |

Ninguno de estos números elige un parser de producción. Una herramienta puede ganar en un corpus y perder en otro, como muestra la diferencia entre el PDF escaneado y la imagen del mismo contenido.

## Límites

El corpus sintético no representa estados bancarios reales. Los tiempos son de una sola corrida en un equipo AMD Ryzen 5 9600X sin GPU.

La auditoría de los cuatro documentos reales vive fuera del repositorio. El repositorio no guarda importes, números de cuenta ni páginas de esos documentos.

El brazo de Luna depende del token de sesión guardado. El token caduca y no es una ruta de producción.

No se ejecutaron tests del proyecto ni Playwright en esta tarea.

Las licencias del código, de las dependencias y de los modelos requieren revisión por separado. `tools/document-parsers/README.md` registra las licencias conocidas y sus límites.
