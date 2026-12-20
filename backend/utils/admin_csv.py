"""Shared output rules for the authenticated staff downloads."""
import csv
from io import StringIO

from fastapi.responses import StreamingResponse


def _cell(value):
    if value is None:
        return ""
    text = str(value)
    # Spreadsheet applications can evaluate formulas even inside CSV quotes.
    # Treat untrusted text as literal, including after leading spaces or a BOM.
    leading = text.lstrip(" \t\r\n\v\f\u00a0\ufeff")
    if leading.startswith(("=", "+", "-", "@", "＝", "＋", "－", "＠")) or text.startswith(("\t", "\r", "\n")):
        return "'" + text
    return text


def admin_csv(filename, columns, records):
    """Use a fixed schema. Never include arbitrary keys from the stored document."""
    async def lines():
        yield ",".join(columns) + "\r\n"
        buffer = StringIO(newline="")
        writer = csv.writer(buffer, quoting=csv.QUOTE_ALL)
        async for row in records:
            buffer.seek(0)
            buffer.truncate()
            writer.writerow(_cell(row.get(key)) for key in columns)
            yield buffer.getvalue()

    return StreamingResponse(lines(), media_type="text/csv", headers={
        "Content-Disposition": f'attachment; filename="{filename}"',
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
    })
