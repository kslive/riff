"""Deterministic, synthetic result files. Does not read the user's documents."""

import base64
import gzip
import hashlib
import io
import json
import struct
import tarfile
import wave
import zipfile
import zlib


def bundle(entries):
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w", zipfile.ZIP_DEFLATED) as z:
        for name, value in entries.items():
            z.writestr(name, value)
    return data.getvalue()


def pages(mark):
    # A two-page PDF with different colours and a visible per-host marker.
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    ]
    for ref in [5, 6]:
        objs.append(
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 360 460] /Resources << /Font << /F1 7 0 R >> >> /Contents {ref} 0 R >>".encode()
        )
    for i, color in enumerate([".12 .17 .45", ".39 .08 .24"], 1):
        content = f"{color} rg 0 0 360 460 re f 1 1 1 rg BT /F1 18 Tf 40 280 Td (Riff {mark} - page {i}) Tj ET\n".encode()
        objs.append(
            f"<< /Length {len(content)} >>\nstream\n".encode() + content + b"endstream"
        )
    objs.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    doc = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, obj in enumerate(objs, 1):
        offsets.append(len(doc))
        doc += f"{i} 0 obj\n".encode() + obj + b"\nendobj\n"
    start = len(doc)
    doc += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    for pos in offsets:
        doc += f"{pos:010} 00000 n \n".encode()
    doc += f"trailer << /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n".encode()
    return bytes(doc)


def picture(mark):
    def chunk(tag, data):
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data))
        )

    width, height = 180, 100
    rgb = hashlib.sha256(mark.encode()).digest()[:3]
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress((b"\0" + rgb * width) * height))
        + chunk(b"IEND", b"")
    )


def samples(mark):
    data = io.BytesIO()
    with wave.open(data, "wb") as w:
        w.setparams((1, 2, 16000, 0, "NONE", ""))
        w.writeframes(hashlib.sha256(mark.encode()).digest() + bytes(31968))
    tar = io.BytesIO()
    with tarfile.open(fileobj=tar, mode="w") as a:
        info = tarfile.TarInfo(name=mark + ".txt")
        info.size = len(mark)
        a.addfile(info, io.BytesIO(mark.encode()))

    # Minimal OOXML structures exercise presentation only. No macros or external resources.
    def para(prefix):
        return f'<{prefix}:root xmlns:{prefix}="urn:test"><{prefix}:p><{prefix}:r><{prefix}:t>{mark}</{prefix}:t></{prefix}:r></{prefix}:p></{prefix}:root>'

    files = {
        "md": f"# Отчёт · {mark}\n\n**Результат**\n\n```js\nprint('{mark}')\n```\n\n<script>throw 1</script>\n".encode(),
        "html": (
            f'<meta charset="utf-8"><h1>{mark}</h1><script>document.body.innerText="danger"</script>'
        ).encode(),
        "pdf": pages(mark),
        "png": picture(mark),
        "csv": f'Имя;Данные\r\n{mark};"Тест; 2"\r\n"цитата ""тут""";"А\nБ"\r\n'.encode(),
        "txt": (mark + "\n").encode()
        + b"First line\n" * 76000
        + ("Последняя строка · " + mark).encode(),
        "svg": f'<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120"><script>throw 1</script><text x="20" y="50">{mark}</text></svg>'.encode(),
        "json": (
            '{"mac":"' + mark + '","counter":98765432109876543210,"data":"a,b : { }"}'
        ).encode(),
        "zip": bundle({"folder/" + mark + ".txt": mark, "<b>test</b>.md": mark}),
        "docx": bundle({"word/document.xml": para("w")}),
        "xlsx": bundle(
            {
                "xl/workbook.xml": '<workbook xmlns:r="urn:test"><sheets><sheet name="Итог" r:id="rId1"/></sheets></workbook>',
                "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
                "xl/worksheets/sheet1.xml": '<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="C1"><v>22</v></c></row></sheetData></worksheet>',
                "xl/sharedStrings.xml": "<sst><si><t>" + mark + "</t></si></sst>",
            }
        ),
        "pptx": bundle(
            {"ppt/slides/slide1.xml": para("a"), "ppt/slides/slide2.xml": para("a")}
        ),
        "tar": tar.getvalue(),
        "gz": gzip.compress(mark.encode()),
        "wav": data.getvalue(),
        "log": b"",
        "tsv": f"A\tB\n{mark}\t42\n".encode(),
    }
    return files


if __name__ == "__main__":
    print(
        json.dumps(
            {k: base64.b64encode(v).decode() for k, v in samples("example").items()}
        )
    )
