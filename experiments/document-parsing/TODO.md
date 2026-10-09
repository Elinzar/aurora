# TODO del benchmark

- [x] Crear el plan y definir el corpus sintético.
- [x] Crear un generador con PDF digital, PDF escaneado, imágenes, XLSX y CSV.
- [x] Crear adaptadores aislados para Poppler, Tesseract, SheetJS, Docling, PaddleOCR, OCRmyPDF y GPT-6 Luna.
- [x] Crear un scorer de coincidencia exacta por fila.
- [x] Ejecutar Poppler, Tesseract y SheetJS con las dependencias disponibles.
- [x] Revisar la imagen limpia con visión nativa en esta sesión y registrar el resultado separado.
- [x] Instalar Docling en un entorno aislado.
- [x] Ejecutar Docling + RapidOCR sobre PDF e imagen; registrar métricas y límites.
- [x] Instalar PaddleOCR en un entorno aislado compartido.
- [x] Ejecutar PaddleOCR-VL, PP-OCRv6 en español y PP-StructureV3.
- [ ] Resolver el error oneDNN de PP-OCRv6 y PP-StructureV3; la ejecución completa conservó el error.
- [x] Instalar OCRmyPDF y ejecutar su brazo.
- [x] Repetir el runner completo y actualizar `results/latest/REPORT.md`.
- [x] Agregar Tesseract con el modelo español de `tessdata_best` y volver a medirlo.
- [x] Agregar pdfplumber y Camelot como brazos.
- [x] Ejecutar GPT-6 Luna con visión nativa por el token de la sesión guardada.
- [x] Evaluar los cuatro documentos reales autorizados y conciliar cada total impreso.
- [ ] Medir LightOnOCR 1B en CPU como brazo local sin GPU.
- [ ] Medir MinerU 4.0 con el backend `pipeline` en CPU.
- [ ] Elegir un lector por familia de formato y escribir la herramienta de Aurora.

**Límite:** no ejecutar tests del proyecto ni Playwright en esta tarea.

**Privacidad:** la auditoría de los documentos reales vive fuera del repositorio. El repositorio no guarda importes, números de cuenta ni páginas de esos documentos.
