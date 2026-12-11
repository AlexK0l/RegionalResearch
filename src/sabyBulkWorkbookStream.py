"""Read the standard Saby company-list XLSX without a full cell graph."""
import sys
import os
import json
import math
import zipfile

COLUMNS = [
    "Название", "ИНН", "КПП", "Адрес", "Фамилия руководителя", "Имя руководителя",
    "Отчество руководителя", "Вид деятельности", "Количество сотрудников", "Телефоны",
    "email", "Выручка", "Стоимость", "Идентификатор ЭДО", "ОКПО", "Рег. номер ПФ",
    "Код филиала", "Сайт", "ЕГАИС", "GLN", "ОГРН"
]
MIB = 1024 * 1024

def require(ok, code):
    if not ok:
        raise ValueError("SABY_BULK_STREAM_" + code)

def run():
    from openpyxl import load_workbook
    file, expected = sys.argv[1], int(sys.argv[2])
    require(0 < expected <= 100000 and os.path.isfile(file)
            and os.path.getsize(file) <= 64 * MIB, "FILE")
    # Reject macros, external links, encrypted or oversized ZIP members.
    # openpyxl read_only iterates actual rows, not a materialized worksheet.
    with zipfile.ZipFile(file) as z:
        seen, size = set(), 0
        infos = z.infolist()
        require(0 < len(infos) <= 1000, "ZIP")
        for member in infos:
            name = member.filename
            size += member.file_size
            require(name not in seen and len(name) <= 512 and "\\" not in name
                    and ":" not in name and not name.startswith("/")
                    and ".." not in name.split("/")
                    and not any(ord(c) < 32 for c in name)
                    and not any(s in name.lower() for s in
                                ("vbaproject", "activex", "embeddings", "externallinks"))
                    and not member.flag_bits & 1
                    and member.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
                    and size <= 192 * MIB, "ZIP_MEMBER")
            seen.add(name)
        require("[Content_Types].xml" in seen and "xl/workbook.xml" in seen, "ZIP")
    wb = load_workbook(file, read_only=True, data_only=False, keep_links=False)
    try:
        require(wb.sheetnames == ["Таблица"] and wb.active.sheet_state == "visible", "SHEET")
        ws = wb.active
        # The provider may retain the original template dimension.
        ws.reset_dimensions()
        def value(cell):
            v = cell.value
            require(cell.data_type not in ("f", "e", "b", "d"), "CELL")
            if type(v) is float and math.isfinite(v) and v.is_integer():
                v = int(v)
            require(v is None or isinstance(v, str) and len(v) <= 32767
                    or type(v) is int and abs(v) <= 9007199254740991, "CELL")
            return v
        header = None
        count = 0
        for index, row in enumerate(ws.iter_rows(), 1):
            require(index <= 100001 and len(row) <= len(COLUMNS), "BOUNDS")
            data = [value(cell) for cell in row]
            data += [None] * (len(COLUMNS) - len(data))
            if index == 1:
                header = [str(x or "").strip() for x in data]
                require(len(set(header)) == len(COLUMNS) and set(header) == set(COLUMNS), "HEADER")
                continue
            if all(x is None or str(x).strip() == "" for x in data):
                continue
            count += 1
            require(count <= expected, "ROW_COUNT")
            print(json.dumps(dict(zip(header, data)), ensure_ascii=False, separators=(",", ":")))
        require(header is not None and count == expected, "ROW_COUNT")
    finally:
        wb.close()

if __name__ == "__main__":
    try:
        run()
    except Exception as e:
        msg = str(e)
        print(msg if msg.startswith("SABY_BULK_STREAM_") and len(msg) < 100
              else "SABY_BULK_STREAM_INVALID_WORKBOOK", file=sys.stderr)
        sys.exit(2)
