"""Exercise an extracted package with a synthetic catalog and receipt."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

root = Path(__file__).resolve().parents[1]
with TemporaryDirectory() as folder:
    base = Path(folder)
    a, b = base / "a.zip", base / "b.zip"
    for candidate in (a, b):
        subprocess.run([sys.executable, str(root / "scripts/package.py"), str(candidate)], check=True)
    assert a.read_bytes() == b.read_bytes()
    extracted = base / "clean"
    with ZipFile(a) as archive:
        assert archive.testzip() is None
        manifest = json.loads(archive.read("SHA256SUMS.json"))
        assert set(archive.namelist()) == set(manifest) | {"SHA256SUMS.json"}
        for name, digest in manifest.items():
            assert hashlib.sha256(archive.read(name)).hexdigest() == digest
        archive.extractall(extracted)
    catalog, backup = base / "catalog.json", base / "backup.json"
    receipt, recovered = base / "receipt.bin", base / "restored.bin"
    receipt.write_bytes(b"fictional receipt\x00\xff")
    def cli(*args, catalog_path=catalog):
        return subprocess.run(["node", "src/cli.js", *map(str, args)],
                              cwd=extracted, env={**os.environ, "GX_WARRANTY_CATALOG": str(catalog_path)},
                              check=True, capture_output=True, text=True).stdout
    cli("add", "sample", "Produto", "Loja", "2026-12-01", "30", "100")
    cli("attach", "sample", receipt)
    original = catalog.read_bytes()
    assert json.loads(cli("summary", "--as-of", "2026-12-01", "--json", "--somente-contagens")) == {"total": 1, "active": 1, "expiring": 1, "expired": 0}
    assert catalog.read_bytes() == original
    cli("backup", backup)
    assert backup.read_bytes() == original == catalog.read_bytes()
    entries = set(base.iterdir())
    assert cli("remove", "sample", "--simular") == "Simulação: 1 compra seria removida (com comprovante); catálogo não alterado.\n"
    assert catalog.read_bytes() == original and set(base.iterdir()) == entries
    cli("remove", "sample")
    cli("validate", catalog_path=backup)
    cli("extract-receipt", "sample", recovered, catalog_path=backup)
    assert recovered.read_bytes() == receipt.read_bytes()
    print(f"Candidate 2x identical: {a.stat().st_size} bytes SHA256 {hashlib.sha256(a.read_bytes()).hexdigest()}")
    print("Verified manifest and isolated CLI backup/recovery with synthetic receipt")
