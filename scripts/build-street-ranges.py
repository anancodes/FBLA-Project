"""Build the Houston-area street-range fallback from public 2025 Census TIGER/Line data.

Pass a directory containing the three county ZIP files downloaded from
https://www2.census.gov/geo/tiger/TIGER2025/ADDRFEAT/ (tl_2025_<FIPS>_addrfeat.zip).
No house points or resident records are included. Endpoints indicate potential numbers.
"""

from collections import defaultdict
import json
from pathlib import Path
import struct
import sys
from zipfile import ZipFile


def records(path):
    with ZipFile(path) as archive:
        data = archive.read(path.stem + ".dbf")
    count, start, size = struct.unpack_from("<IHH", data, 4)
    offsets = {}
    offset = 1
    for pos in range(32, start - 1, 32):
        name = data[pos : pos + 11].split(b"\0")[0].decode()
        length = data[pos + 16]
        offsets[name] = slice(offset, offset + length)
        offset += length
    for pos in range(start, start + count * size, size):
        row = data[pos : pos + size]
        if row[0] == 42:
            continue
        name = row[offsets["FULLNAME"]].decode("latin1").strip()
        if not name:
            continue
        for side in "LR":
            lo, hi, code, parity = (
                row[offsets[key]].strip()
                for key in [
                    side + "FROMHN",
                    side + "TOHN",
                    "ZIP" + side,
                    "PARITY" + side,
                ]
            )
            if not (
                lo.isdigit() and hi.isdigit() and len(code) == 5 and code.isdigit()
            ):
                continue
            first, last = sorted((int(lo), int(hi)))
            if first < 1 or parity not in (b"E", b"O", b"B"):
                continue
            for odd in (0, 1):
                if parity == b"B" or odd == int(parity == b"O"):
                    low, high = first + (first - odd) % 2, last - (last - odd) % 2
                    if low <= high:
                        yield (name, code.decode(), odd), (low, high)


def build(folder):
    ranges = defaultdict(list)
    for county in ("48157", "48201", "48473"):  # Fort Bend, Harris, Waller
        path = folder / f"tl_2025_{county}_addrfeat.zip"
        for key, pair in records(path):
            ranges[key].append(pair)
    # Keep parity, gaps, and ZIP boundaries. Each endpoint pair has the same parity.
    streets = defaultdict(list)
    for (name, code, odd), intervals in sorted(ranges.items()):
        merged = []
        for low, high in sorted(intervals):
            if merged and low <= merged[-1] + 2:
                merged[-1] = max(merged[-1], high)
            else:
                merged.extend((low, high))
        streets[name].append([code, *merged])
    out = Path(__file__).resolve().parents[1] / "volunteerhub-web/vh-web/js/streets"
    out.mkdir(exist_ok=True)
    # An event editor only needs the bucket for the first letter of the street.
    buckets = [{} for _ in range(8)]
    for name, rows in streets.items():
        buckets[ord(name[0].lower()) % len(buckets)][name] = rows
    for i, bucket in enumerate(buckets):
        (out / f"{i}.json").write_text(json.dumps(bucket, separators=(",", ":")) + "\n")
    print(len(streets), "distinct street names")


if __name__ == "__main__":
    build(Path(sys.argv[1]))
