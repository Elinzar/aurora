# Plan del benchmark

## Meta

Comparar extracción de filas financieras en español con herramientas locales y open source. Comparar la visión nativa de GPT-6 Luna cuando haya acceso al API.

## Prueba de aceptación

Cada brazo procesa el mismo corpus. El scorer compara fecha, descripción, importe con signo y moneda contra la verdad de terreno. El reporte muestra filas exactas, omisiones, filas extra, tiempo y bloqueos.

El corpus incluye PDF digital, PDF escaneado, imagen limpia, imagen degradada, XLSX y CSV. Incluye dos monedas, una fila oculta y un resumen que no se debe importar.

## Alcance

- Mantener los adaptadores fuera de `src/`.
- Ejecutar cada brazo en orden y guardar su JSON y log.
- Usar entornos Python aislados para Docling, PaddleOCR y OCRmyPDF.
- Separar las filas de movimientos de resúmenes y filas ocultas.
- Registrar la licencia del código y la licencia de cada modelo por separado.

## Fuera de alcance

- No cambiar la aplicación Aurora.
- No usar documentos Itaú ni otros documentos privados.
- No ejecutar las suites del proyecto ni Playwright.
- No elegir un parser de producción solo con datos sintéticos.
- No llamar GPT-6 Luna por API sin una clave disponible.

## Brazos

1. Poppler `pdftotext` sobre PDF digital y escaneado.
2. OCRmyPDF y Tesseract sobre PDF escaneado.
3. Tesseract sobre imagen limpia y degradada.
4. SheetJS CE sobre XLSX y CSV.
5. Docling con RapidOCR sobre PDF digital, PDF escaneado e imagen.
6. PaddleOCR-VL 1.6, PP-OCRv6 en español y PP-StructureV3 sobre imagen.
7. GPT-6 Luna con esfuerzo bajo y alto cuando el API esté disponible.
8. Visión nativa de la sesión actual como observación separada, no como llamada reproducible al API.

## Lectura de resultados

El scorer exige coincidencia exacta de las cuatro columnas. Una puntuación de 100 % en este corpus solo demuestra que el brazo procesó estos ejemplos sintéticos. La selección para producción requiere documentos representativos autorizados y revisión de signos, monedas, totales, omisiones y duplicados.
