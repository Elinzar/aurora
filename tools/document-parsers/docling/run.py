#!/usr/bin/env python3
"""Parse a local PDF or image with Docling."""
import argparse
import importlib
import importlib.metadata
import json

parser = argparse.ArgumentParser()
parser.add_argument("input")
args = parser.parse_args()
try:
    base_models = importlib.import_module("docling.datamodel.base_models")
    pipeline_options = importlib.import_module("docling.datamodel.pipeline_options")
    converter_module = importlib.import_module("docling.document_converter")
    InputFormat = base_models.InputFormat
    PdfPipelineOptions = pipeline_options.PdfPipelineOptions
    RapidOcrOptions = pipeline_options.RapidOcrOptions
    DocumentConverter = converter_module.DocumentConverter
    PdfFormatOption = converter_module.PdfFormatOption
    ImageFormatOption = converter_module.ImageFormatOption
except Exception as error:
    print(json.dumps({"tool": "docling", "status": "blocked", "reason": f"docling import failed: {error}"}))
    raise SystemExit(2) from None
try:
    options = PdfPipelineOptions(do_ocr=True, do_table_structure=True, ocr_options=RapidOcrOptions(lang=["es"]))
    converter = DocumentConverter(format_options={
        InputFormat.PDF: PdfFormatOption(pipeline_options=options),
        InputFormat.IMAGE: ImageFormatOption(pipeline_options=options),
    })
    result = converter.convert(args.input)
    document = result.document
    output = {
        "tool": "docling",
        "status": "ok",
        "version": importlib.metadata.version("docling"),
        "ocr_engine": "RapidOCR",
        "ocr_language": "es",
        "markdown": document.export_to_markdown(),
        "json": document.export_to_dict(),
        "pages": len(getattr(document, "pages", {})),
    }
    print(json.dumps(output, ensure_ascii=False, default=str))
except Exception as error:
    print(json.dumps({"tool": "docling", "status": "failed", "reason": str(error)}))
    raise SystemExit(1) from error
