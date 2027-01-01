"""Build a deterministic internal source candidate; no catalog or receipts."""
import argparse
import hashlib
import json
import os
import stat
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
MAX_SOURCE_BYTES = 2_000_000
FILES = ("README.md", "package.json", "src/catalog.js", "src/cli.js",
         "src/export.js", "src/report-text.js", "src/receipt.js", "src/storage.js", "src/stable-read.js", "src/warranty.js",
         "docs/GUIA_DE_VALIDACAO.md", "docs/ENGENHARIA_REVERSA.md",
         "docs/specs/001-data-de-referencia.md", "docs/specs/002-edicao-de-campos-juntos.md",
         "docs/specs/003-opcoes-de-consulta.md", "scripts/package.py", "scripts/verify-package.py",
         "scripts/benchmark.mjs", "test/backup-cli.test.js", "test/catalog.test.js", "test/cli.test.js",
         "test/concurrent-cli.test.js", "test/edit-cli.test.js", "test/export.test.js",
         "test/receipt-cli.test.js", "test/storage.test.js", "test/warranty.test.js")
def fingerprint(info):
    return (info.st_dev, info.st_ino, info.st_mode, info.st_nlink,
            info.st_size, info.st_mtime_ns, info.st_ctime_ns)


def source_fingerprint(path):
    # Do not follow aliases or include accidentally linked private files.
    if path.resolve() != path:
        raise ValueError("candidate source must be a regular unlinked file")
    before = path.lstat()
    if not stat.S_ISREG(before.st_mode) or before.st_nlink != 1:
        raise ValueError("candidate source must be a regular unlinked file")
    if before.st_size > MAX_SOURCE_BYTES:
        raise ValueError("candidate source exceeds size limit")
    return fingerprint(before)


def read_source(path):
    before = source_fingerprint(path)
    flags = os.O_RDONLY | getattr(os, "O_BINARY", 0)
    flags |= getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    with os.fdopen(os.open(path, flags), "rb") as stream:
        opened = os.fstat(stream.fileno())
        if fingerprint(opened) != before:
            raise ValueError("candidate source changed during read")
        data = stream.read(MAX_SOURCE_BYTES + 1)
        if len(data) > MAX_SOURCE_BYTES:
            raise ValueError("candidate source exceeds size limit")
        after = os.fstat(stream.fileno())
        current = path.lstat()
        if (len(data) != opened.st_size or fingerprint(opened) != fingerprint(after)
                or fingerprint(after) != fingerprint(current) or path.resolve() != path):
            raise ValueError("candidate source changed during read")
    return data


def build(output):
    fingerprints = {name: source_fingerprint(ROOT / name) for name in FILES}
    contents = {name: read_source(ROOT / name) for name in FILES}
    contents["SHA256SUMS.json"] = (json.dumps({name: hashlib.sha256(data).hexdigest()
                                            for name, data in contents.items()},
                                           sort_keys=True, indent=2) + "\n").encode()
    # Publish only a complete archive; never overwrite an existing destination.
    fd, temporary = tempfile.mkstemp(prefix=".warranty-package-", suffix=".tmp",
                                     dir=output.parent)
    try:
        with os.fdopen(fd, "w+b") as stream:
            with ZipFile(stream, "w") as archive:
                for name, data in sorted(contents.items()):
                    info = ZipInfo(name, (1980, 1, 1, 0, 0, 0))
                    info.create_system = 3
                    info.external_attr = 0o100644 << 16
                    archive.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=9)
            stream.flush()
            with ZipFile(stream) as archive:
                if archive.testzip() is not None:
                    raise ValueError("candidate archive failed CRC verification")
            os.fsync(stream.fileno())
        for name, expected in fingerprints.items():
            if source_fingerprint(ROOT / name) != expected:
                raise ValueError("candidate source changed during packaging")
        os.link(temporary, output)
    finally:
        os.unlink(temporary)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    build(args.output)
