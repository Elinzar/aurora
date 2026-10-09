# Experimentos de parseo documental

Este banco compara parsers aislados del código de Aurora. El corpus contiene seis transacciones ficticias, un resumen que no es movimiento, dos monedas y una hoja Excel con una fila oculta. El generador crea PDF digital, PDF escaneado, imágenes, XLSX y CSV.

## Ejecutar

Desde la raíz del repositorio:

```sh
python3 experiments/document-parsing/generate_corpus.py
python3 experiments/document-parsing/run.py --tool all
```

El runner procesa cada herramienta en orden y guarda JSON, logs y métricas en `experiments/document-parsing/results/latest/`.

Para ejecutar un brazo solo:

```sh
python3 experiments/document-parsing/run.py --tool tesseract-clean
python3 experiments/document-parsing/run.py --tool pdftotext-digital
```

El valor de `--tool` debe coincidir con un nombre de `JOBS` en `run.py`. `score.py` calcula coincidencia exacta de filas con la verdad de `corpus/ground-truth.json`. El informe de resultados está en `results/latest/REPORT.md`.

## Brazos

- `pdftotext-digital` extrae la capa de texto nativa con Poppler.
- `pdftotext-scanned` comprueba si un PDF escaneado contiene una capa de texto.
- `ocrmypdf-scan` añade una capa OCR al PDF escaneado y extrae el texto.
- `tesseract-clean` y `tesseract-degraded` extraen texto y cajas OCR.
- `sheetjs-xlsx` y `sheetjs-csv` leen archivos tabulares con SheetJS CE.
- `docling-pdf` y `docling-scan-pdf` procesan PDF digital y escaneado con Docling y RapidOCR en español.
- `docling-scan` procesa la imagen escaneada con Docling y RapidOCR en español.
- `paddle-vl-scan` ejecuta PaddleOCR-VL 1.6.
- `paddle-text-es` ejecuta PP-OCRv6 con `lang=es`.
- `paddle-structure-scan` ejecuta PP-StructureV3 con sus modelos predeterminados.
- `gpt6-luna-low` y `gpt6-luna-high` usan el API Responses y requieren `OPENAI_API_KEY`.

## Límites

El corpus es sintético y pequeño. El resultado sirve para comprobar la ejecución y detectar errores claros. No sirve para elegir un parser de producción.

El runner no instala dependencias. Marca `blocked` cuando falta un paquete o una credencial. Tesseract en este entorno solo tiene `eng` y `osd`; sus resultados no miden un modelo OCR español.

El modelo GPT-6 Luna de esta sesión puede leer imágenes. Esa prueba de sesión no equivale a una llamada reproducible al API. El API adapter queda en `tools/document-parsers/gpt6-luna/run.py`.

Los documentos Itaú y otros documentos reales privados no forman parte del corpus.
