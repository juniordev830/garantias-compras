"""Build a deterministic internal source candidate; no catalog or receipts."""
import argparse
import hashlib
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
FILES = ("README.md", "package.json", "src/catalog.js", "src/cli.js",
         "src/export.js", "src/report-text.js", "src/receipt.js", "src/storage.js", "src/warranty.js",
         "docs/GUIA_DE_VALIDACAO.md", "docs/ENGENHARIA_REVERSA.md",
         "docs/specs/001-data-de-referencia.md", "docs/specs/002-edicao-de-campos-juntos.md",
         "docs/specs/003-opcoes-de-consulta.md", "scripts/package.py", "scripts/verify-package.py",
         "scripts/benchmark.mjs", "test/backup-cli.test.js", "test/catalog.test.js", "test/cli.test.js",
         "test/concurrent-cli.test.js", "test/edit-cli.test.js", "test/export.test.js",
         "test/receipt-cli.test.js", "test/storage.test.js", "test/warranty.test.js")
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("output", type=Path)
args = parser.parse_args()
contents = {name: (ROOT / name).read_bytes() for name in FILES}
contents["SHA256SUMS.json"] = (json.dumps({name: hashlib.sha256(data).hexdigest()
                                        for name, data in contents.items()},
                                       sort_keys=True, indent=2) + "\n").encode()
with args.output.open("xb") as stream, ZipFile(stream, "w") as archive:
    for name, data in sorted(contents.items()):
        info = ZipInfo(name, (1980, 1, 1, 0, 0, 0))
        info.create_system = 3
        info.external_attr = 0o100644 << 16
        archive.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=9)
