# Tools de parseo

Cada carpeta contiene un ejecutable de una herramienta. Estos ejecutables no importan código de `src/` ni inicializan la aplicación.

| Carpeta | Ejecución | Requisito externo |
|---|---|---|
| `pdf-native` | `python3 tools/document-parsers/pdf-native/run.py archivo.pdf` | Poppler `pdftotext` |
| `ocrmypdf` | `tools/document-parsers/ocrmypdf/.venv/bin/python tools/document-parsers/ocrmypdf/run.py escaneo.pdf` | OCRmyPDF, Tesseract, Ghostscript y Poppler |
| `tesseract` | `python3 tools/document-parsers/tesseract/run.py imagen.png` | Tesseract y `pdftoppm` para PDF |
| `sheetjs` | `node tools/document-parsers/sheetjs/run.mjs archivo.xlsx` | `xlsx` en Node o el bundle local de `vendor/xlsx` |
| `paddle-vl` | `tools/document-parsers/paddle-vl/.venv/bin/python tools/document-parsers/paddle-vl/run.py imagen.png` | PaddleOCR-VL 1.6 |
| `paddle-text` | `tools/document-parsers/paddle-vl/.venv/bin/python tools/document-parsers/paddle-text/run.py imagen.png` | PaddleOCR y PP-OCRv6 |
| `paddle-structure` | `tools/document-parsers/paddle-vl/.venv/bin/python tools/document-parsers/paddle-structure/run.py imagen.png` | PaddleOCR y PP-StructureV3 |
| `docling` | `tools/document-parsers/docling/.venv/bin/python tools/document-parsers/docling/run.py archivo.pdf` | Docling y RapidOCR |
| `pdfplumber` | `tools/document-parsers/pdfplumber/.venv/bin/python tools/document-parsers/pdfplumber/run.py archivo.pdf` | pdfplumber |
| `camelot` | `tools/document-parsers/pdfplumber/.venv/bin/python tools/document-parsers/camelot/run.py archivo.pdf` | Camelot y Ghostscript |
| `gpt6-luna` | `python3 tools/document-parsers/gpt6-luna/run.py --effort low imagen.png` | `OPENAI_API_KEY` y acceso al Responses API |
| `gpt6-luna-oauth` | `python3 tools/document-parsers/gpt6-luna-oauth/run.py imagen.png` | Token de la sesión guardada. La variable `AURORA_OAUTH_TOKEN_FILE` cambia el archivo |

Cada ejecutable escribe un documento JSON en stdout. Cada ejecutable registra `blocked` cuando falta una dependencia. El ejecutable de GPT-6 Luna no imprime la clave de API.

Instala las dependencias en entornos aislados:

```sh
uv venv --python 3.12 tools/document-parsers/paddle-vl/.venv
uv pip install --python tools/document-parsers/paddle-vl/.venv/bin/python -r tools/document-parsers/paddle-vl/requirements.txt
uv venv --python 3.12 tools/document-parsers/docling/.venv
uv pip install --python tools/document-parsers/docling/.venv/bin/python -r tools/document-parsers/docling/requirements.txt
uv venv --python 3.12 tools/document-parsers/ocrmypdf/.venv
uv pip install --python tools/document-parsers/ocrmypdf/.venv/bin/python -r tools/document-parsers/ocrmypdf/requirements.txt
uv venv --python 3.12 tools/document-parsers/pdfplumber/.venv
uv pip install --python tools/document-parsers/pdfplumber/.venv/bin/python -r tools/document-parsers/pdfplumber/requirements.txt
```

Los wrappers de Paddle comparten el entorno `paddle-vl/.venv`. Los wrappers de pdfplumber y Camelot comparten el entorno `pdfplumber/.venv`. El runner usa el entorno compartido si no existe uno propio. Las reglas `.gitignore` excluyen los entornos y sus cachés.

El benchmark busca el modelo español de Tesseract en `experiments/document-parsing/tessdata/`. El directorio del sistema solo trae `eng` y `osd`. Descarga `spa.traineddata` de `tessdata_best` dentro de ese directorio. La regla `.gitignore` excluye el directorio.

El adaptador `gpt6-luna-oauth` lee el token y nunca lo imprime. El adaptador no escribe el token en ningún archivo.

Las licencias del código y de los modelos son distintas. Poppler usa GPL-2.0-or-later. Tesseract usa Apache-2.0. OCRmyPDF usa MPL-2.0. SheetJS CE usa Apache-2.0. PaddleOCR usa Apache-2.0. Docling usa MIT. pdfplumber usa MIT. Camelot usa MIT y requiere Ghostscript, que usa AGPL-3.0. Revisa por separado la licencia de RapidOCR y la de sus modelos. Revisa la licencia de cada modelo antes de usarlo. GPT-6 Luna usa un servicio propietario.
