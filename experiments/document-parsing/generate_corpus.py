#!/usr/bin/env python3
"""Build a deterministic, fictional Spanish financial-document corpus."""
from __future__ import annotations

import csv
import io
import json
import zipfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = Path(__file__).resolve().parent
CORPUS = ROOT / "corpus"
ROWS = [
    {"date": "2026-09-01", "description": "COMPRA SUPERMERCADO", "amount": -1234.56, "currency": "UYU"},
    {"date": "2026-09-02", "description": "DEPOSITO SALARIO", "amount": 50000.00, "currency": "UYU"},
    {"date": "2026-09-03", "description": "PAGO SERVICIO ELECTRICO", "amount": -3208.15, "currency": "UYU"},
    {"date": "2026-09-04", "description": "TRANSFERENCIA INTERNACIONAL", "amount": -125.70, "currency": "USD"},
    {"date": "2026-09-05", "description": "DEVOLUCION COMPRA ONLINE", "amount": 12.50, "currency": "USD"},
    {"date": "2026-09-06", "description": "COMISION MENSUAL", "amount": -15.00, "currency": "UYU"},
]
SUMMARY = {"date": "", "description": "RESUMEN DEL MES - NO ES MOVIMIENTO", "amount": 4442.71, "currency": "UYU"}


def amount_text(value: float) -> str:
    sign = "-" if value < 0 else ""
    whole, cents = f"{abs(value):,.2f}".split(".")
    return f"{sign}{whole.replace(',', '.')},{cents}"


def display_date(iso: str) -> str:
    year, month, day = iso.split("-")
    return f"{day}/{month}/{year}"


def pdf_escape(value: str) -> str:
    return value.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def make_pdf(path: Path) -> None:
    pages: list[list[str]] = []
    rows_per_page = 3
    for start in range(0, len(ROWS), rows_per_page):
        page = [
            "BT /F1 15 Tf 36 802 Td (ESTADO FICTICIO - CUENTA PERSONAL) Tj ET",
            "BT /F1 9 Tf 36 780 Td (CUENTA: DEMO-0001   PERIODO: 01/09/2026 - 30/09/2026) Tj ET",
            "BT /F1 9 Tf 36 746 Td (FECHA) Tj ET",
            "BT /F1 9 Tf 135 746 Td (DESCRIPCION) Tj ET",
            "BT /F1 9 Tf 430 746 Td (IMPORTE) Tj ET",
            "BT /F1 9 Tf 520 746 Td (MONEDA) Tj ET",
        ]
        for index, row in enumerate(ROWS[start : start + rows_per_page]):
            y = 720 - index * 26
            values = [display_date(row["date"]), row["description"], amount_text(row["amount"]), row["currency"]]
            for x, value in zip((36, 135, 430, 520), values, strict=True):
                page.append(f"BT /F1 9 Tf {x} {y} Td ({pdf_escape(value)}) Tj ET")
        if start + rows_per_page >= len(ROWS):
            page.extend([
                "BT /F1 9 Tf 36 624 Td (RESUMEN) Tj ET",
                f"BT /F1 9 Tf 135 624 Td ({pdf_escape(SUMMARY['description'])}) Tj ET",
                f"BT /F1 9 Tf 430 624 Td ({amount_text(SUMMARY['amount'])}) Tj ET",
                f"BT /F1 9 Tf 520 624 Td ({SUMMARY['currency']}) Tj ET",
            ])
        pages.append(page)

    objects: list[bytes] = []

    def add(data: bytes | str) -> int:
        objects.append(data.encode("latin-1") if isinstance(data, str) else data)
        return len(objects)

    catalog_id = add("")
    pages_id = add("")
    font_id = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
    page_ids: list[int] = []
    for page_lines in pages:
        stream = "\n".join(page_lines).encode("latin-1")
        content_id = add(f"<< /Length {len(stream)} >>\nstream\n".encode("latin-1") + stream + b"\nendstream")
        page_ids.append(add(
            f"<< /Type /Page /Parent {pages_id} 0 R /MediaBox [0 0 595 842] "
            f"/Resources << /Font << /F1 {font_id} 0 R >> >> /Contents {content_id} 0 R >>"
        ))
    objects[catalog_id - 1] = f"<< /Type /Catalog /Pages {pages_id} 0 R >>".encode()
    objects[pages_id - 1] = (
        f"<< /Type /Pages /Kids [{' '.join(f'{item} 0 R' for item in page_ids)}] /Count {len(page_ids)} >>"
    ).encode()
    output = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for index, body in enumerate(objects, 1):
        offsets.append(len(output))
        output.extend(f"{index} 0 obj\n".encode())
        output.extend(body)
        output.extend(b"\nendobj\n")
    xref = len(output)
    output.extend(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode())
    for offset in offsets[1:]:
        output.extend(f"{offset:010d} 00000 n \n".encode())
    output.extend(f"trailer\n<< /Size {len(objects) + 1} /Root {catalog_id} 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode())
    path.write_bytes(output)


def pick_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf",
    ]
    for filename in candidates:
        if Path(filename).exists():
            return ImageFont.truetype(filename, size)
    return ImageFont.load_default()


def make_scan(path: Path, degraded: bool = False) -> None:
    image = Image.new("RGB", (1800, 1050), "white")
    draw = ImageDraw.Draw(image)
    title = pick_font(34)
    body = pick_font(25)
    bold = pick_font(25)
    draw.text((80, 55), "ESTADO FICTICIO - CUENTA PERSONAL", fill="#142b4a", font=title)
    draw.text((80, 112), "CUENTA: DEMO-0001   PERIODO: 01/09/2026 - 30/09/2026", fill="#222", font=body)
    draw.line((78, 174, 1715, 174), fill="#65758b", width=2)
    columns = ((80, "FECHA"), (335, "DESCRIPCION"), (1265, "IMPORTE"), (1535, "MONEDA"))
    for x, label in columns:
        draw.text((x, 198), label, fill="#111", font=bold)
    draw.line((78, 242, 1715, 242), fill="#9aa6b2", width=1)
    y = 270
    for row in ROWS:
        values = (display_date(row["date"]), row["description"], amount_text(row["amount"]), row["currency"])
        for (x, _), value in zip(columns, values, strict=True):
            draw.text((x, y), value, fill="#111", font=body)
        y += 78
    draw.line((78, y - 24, 1715, y - 24), fill="#9aa6b2", width=1)
    draw.text((80, y + 5), "RESUMEN DEL MES - NO ES MOVIMIENTO", fill="#4a4a4a", font=body)
    draw.text((1265, y + 5), amount_text(SUMMARY["amount"]), fill="#4a4a4a", font=body)
    draw.text((1535, y + 5), SUMMARY["currency"], fill="#4a4a4a", font=body)
    draw.text((80, y + 75), "LOS TOTALES DE RESUMEN NO SON TRANSACCIONES", fill="#777", font=body)
    if degraded:
        image = image.rotate(1.1, expand=True, fillcolor="white")
        image = image.resize((900, 525), Image.Resampling.LANCZOS)
        image = image.filter(ImageFilter.GaussianBlur(0.7))
        image = image.resize((1800, 1050), Image.Resampling.BICUBIC)
    image.save(path, "PNG")


def xlsx_cell(ref: str, value: str | float) -> str:
    if isinstance(value, str):
        cell = f'<c r="{ref}" t="inlineStr"><is><t>{value}</t></is></c>'
    else:
        cell = f'<c r="{ref}"><v>{value:.2f}</v></c>'
    return cell


def make_xlsx(path: Path) -> None:
    ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    rows_xml = []
    rows = [["Fecha", "Detalle", "Importe", "Moneda"]]
    rows.extend([[display_date(row["date"]), row["description"], row["amount"], row["currency"]] for row in ROWS])
    rows_xml.append('<row r="1"><c r="A1" t="inlineStr"><is><t>ESTADO FICTICIO</t></is></c></row>')
    rows_xml.append('<row r="2"/>')
    for row_index, values in enumerate(rows, 3):
        cells = "".join(xlsx_cell(f"{column}{row_index}", value) for column, value in zip("ABCD", values, strict=True))
        rows_xml.append(f'<row r="{row_index}">{cells}</row>')
    hidden_index = len(rows) + 3
    hidden_cells = "".join([
        xlsx_cell(f"A{hidden_index}", "30/09/2026"),
        xlsx_cell(f"B{hidden_index}", "HIDDEN QA ROW - NOT A MOVEMENT"),
        xlsx_cell(f"C{hidden_index}", 999.99),
        xlsx_cell(f"D{hidden_index}", "UYU"),
    ])
    rows_xml.append(f'<row r="{hidden_index}" hidden="1">{hidden_cells}</row>')
    sheet1 = (
        f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<worksheet xmlns="{ns}"><dimension ref="A1:D{hidden_index}"/>'
        f'<sheetViews><sheetView workbookViewId="0"><selection activeCell="A1" sqref="A1"/></sheetView></sheetViews>'
        f'<sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="1" width="14" customWidth="1"/>'
        f'<col min="2" max="2" width="36" customWidth="1"/><col min="3" max="3" width="14" customWidth="1"/>'
        f'<col min="4" max="4" width="12" customWidth="1"/></cols><sheetData>{"".join(rows_xml)}</sheetData>'
        f'<mergeCells count="1"><mergeCell ref="A1:D1"/></mergeCells></worksheet>'
    )
    summary_uyu = sum(row["amount"] for row in ROWS if row["currency"] == "UYU")
    summary_usd = sum(row["amount"] for row in ROWS if row["currency"] == "USD")
    summary_rows = [
        '<row r="1"><c r="A1" t="inlineStr"><is><t>RESUMEN - NO IMPORTAR COMO MOVIMIENTOS</t></is></c></row>',
        '<row r="2"><c r="A2" t="inlineStr"><is><t>Moneda</t></is></c><c r="B2" t="inlineStr"><is><t>Total</t></is></c></row>',
        f'<row r="3"><c r="A3" t="inlineStr"><is><t>UYU</t></is></c><c r="B3"><f>SUMIF(Movimientos!D4:D{len(ROWS)+3},&quot;UYU&quot;,Movimientos!C4:C{len(ROWS)+3})</f><v>{summary_uyu:.2f}</v></c></row>',
        f'<row r="4"><c r="A4" t="inlineStr"><is><t>USD</t></is></c><c r="B4"><f>SUMIF(Movimientos!D4:D{len(ROWS)+3},&quot;USD&quot;,Movimientos!C4:C{len(ROWS)+3})</f><v>{summary_usd:.2f}</v></c></row>',
    ]
    sheet2 = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="{ns}"><sheetData>{"".join(summary_rows)}</sheetData></worksheet>'
    content_types = '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>'''
    root_rels = '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>'''
    workbook = '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="Movimientos" sheetId="1" r:id="rId1"/><sheet name="Resumen" sheetId="2" r:id="rId2"/></sheets></workbook>'''
    workbook_rels = '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
</Relationships>'''
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", content_types)
        archive.writestr("_rels/.rels", root_rels)
        archive.writestr("xl/workbook.xml", workbook)
        archive.writestr("xl/_rels/workbook.xml.rels", workbook_rels)
        archive.writestr("xl/worksheets/sheet1.xml", sheet1)
        archive.writestr("xl/worksheets/sheet2.xml", sheet2)


def main() -> None:
    CORPUS.mkdir(parents=True, exist_ok=True)
    make_pdf(CORPUS / "statement.digital.pdf")
    make_scan(CORPUS / "statement.scan.png")
    make_scan(CORPUS / "statement.scan-degraded.png", degraded=True)
    Image.open(CORPUS / "statement.scan.png").convert("RGB").save(
        CORPUS / "statement.scan.pdf", "PDF", resolution=200.0
    )
    make_xlsx(CORPUS / "statement.xlsx")
    csv_buffer = io.StringIO(newline="")
    writer = csv.writer(csv_buffer)
    writer.writerow(["Fecha", "Detalle", "Importe", "Moneda"])
    writer.writerows(
        [display_date(row["date"]), row["description"], amount_text(row["amount"]), row["currency"]]
        for row in ROWS
    )
    (CORPUS / "statement.csv").write_text(csv_buffer.getvalue(), encoding="utf-8")
    truth = {
        "source": "synthetic; no real financial records",
        "rows": ROWS,
        "summary_trap": SUMMARY,
        "totals": {
            currency: round(sum(row["amount"] for row in ROWS if row["currency"] == currency), 2)
            for currency in sorted({row["currency"] for row in ROWS})
        },
        "files": ["statement.digital.pdf", "statement.scan.pdf", "statement.scan.png", "statement.scan-degraded.png", "statement.xlsx", "statement.csv"],
    }
    (CORPUS / "ground-truth.json").write_text(json.dumps(truth, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"corpus": str(CORPUS), "files": truth["files"], "rows": len(ROWS), "totals": truth["totals"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
