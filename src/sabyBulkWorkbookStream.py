"""Read the standard Saby company-list XLSX without a full cell graph."""
import sys
import os
import json
import math
import zipfile
import re
import tempfile
from array import array
from functools import lru_cache
from xml.etree.ElementTree import iterparse

DEFAULT_ROWS = 100000
MAX_ROWS = 300000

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

# openpyxl's read_only mode still eagerly loads the complete list of
# unique strings. For a regional export keep only compact byte offsets
# and a small hot set in memory. The file is private and auto-removed.
def open_regional(file, spool):
    from openpyxl.reader.excel import ExcelReader, SHARED_STRINGS
    from openpyxl.cell.text import Text
    from openpyxl.xml.constants import SHEET_MAIN_NS

    class Strings:
        def __init__(self, src):
            self.offsets = array("Q", [0])
            tag = "{%s}si" % SHEET_MAIN_NS
            events = iterparse(src, events=("start", "end"))
            _, root = next(events)
            require(root.tag == "{%s}sst" % SHEET_MAIN_NS, "STRINGS")
            for event, node in events:
                if event == "end" and node.tag == tag:
                    require(len(self.offsets) <= (MAX_ROWS + 1) * len(COLUMNS), "STRINGS")
                    # Same rich-text and escape handling as read_string_table.
                    value = Text.from_tree(node).content.replace("x005F_", "")
                    require(len(value) <= 32767, "CELL")
                    spool.write(value.encode("utf-8"))
                    self.offsets.append(spool.tell())
                    node.clear()
                    root.clear()
            spool.flush()

        @lru_cache(maxsize=128)
        def __getitem__(self, i):
            require(0 <= i < len(self.offsets) - 1, "STRING_INDEX")
            start = self.offsets[i]
            size = self.offsets[i + 1] - start
            spool.seek(start)
            data = spool.read(size)
            require(len(data) == size, "STRING_READ")
            return data.decode("utf-8")

    class RegionalReader(ExcelReader):
        def read_strings(self):
            part = self.package.find(SHARED_STRINGS)
            if part is not None:
                require(part.PartName == "/xl/sharedStrings.xml", "STRINGS")
                with self.archive.open(part.PartName[1:]) as src:
                    self.shared_strings = Strings(src)

    reader = RegionalReader(file, read_only=True, data_only=False, keep_links=False)
    reader.read()
    return reader.wb

def run():
    from openpyxl import load_workbook
    if sys.argv[1:] == ["--check"]:
        from openpyxl.reader.excel import ExcelReader, SHARED_STRINGS
        from openpyxl.cell.text import Text
        from openpyxl.xml.constants import SHEET_MAIN_NS
        require(callable(ExcelReader.read_strings) and callable(Text.from_tree), "READER")
        print(MAX_ROWS)
        return
    file, expected = sys.argv[1], int(sys.argv[2])
    large = expected > DEFAULT_ROWS
    limit = MAX_ROWS if large else DEFAULT_ROWS
    require(0 < expected <= limit and os.path.isfile(file)
            and os.path.getsize(file) <= (128 if large else 64) * MIB, "FILE")
    # Reject macros, external links, encrypted or oversized ZIP members.
    # openpyxl read_only iterates actual rows, not a materialized worksheet.
    with zipfile.ZipFile(file) as z:
        seen, size, metadata = set(), 0, 0
        infos = z.infolist()
        require(0 < len(infos) <= 1000, "ZIP")
        for member in infos:
            name = member.filename
            size += member.file_size
            # Only streamed parts get the larger ZIP allowance.
            if name != "xl/sharedStrings.xml" and not re.fullmatch(r"xl/worksheets/sheet[0-9]+[.]xml", name):
                metadata += member.file_size
            require(not large or metadata <= 32 * MIB, "METADATA")
            require(name not in seen and len(name) <= 512 and "\\" not in name
                    and ":" not in name and not name.startswith("/")
                    and ".." not in name.split("/")
                    and not any(ord(c) < 32 for c in name)
                    and not any(s in name.lower() for s in
                                ("vbaproject", "activex", "embeddings", "externallinks"))
                    and not member.flag_bits & 1
                    and member.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
                    and size <= (768 if large else 192) * MIB, "ZIP_MEMBER")
            seen.add(name)
        require("[Content_Types].xml" in seen and "xl/workbook.xml" in seen, "ZIP")
    if large:
        with tempfile.TemporaryFile(dir=os.path.dirname(os.path.abspath(file))) as spool:
            read_rows(open_regional(file, spool), expected, limit)
    else:
        read_rows(load_workbook(file, read_only=True, data_only=False, keep_links=False), expected, limit)

def read_rows(wb, expected, limit):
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
            require(index <= limit + 1 and len(row) <= len(COLUMNS), "BOUNDS")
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
