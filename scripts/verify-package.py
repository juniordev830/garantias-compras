"""Exercise an extracted package with a synthetic catalog and receipt."""
import hashlib
import importlib.util
import json
import os
import shutil
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch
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
    # Simulate accidentally substituted source paths in a disposable copy.
    checkout = base / "checkout"
    shutil.copytree(extracted, checkout)
    source = checkout / "README.md"
    outside = base / "synthetic-private.txt"
    outside.write_bytes(b"fictional private material")
    initial = source.read_bytes()
    for link_kind in ("hardlink", "symlink"):
        source.unlink()
        if link_kind == "hardlink":
            os.link(outside, source)
        else:
            if os.name != "posix":
                source.write_bytes(initial)
                continue
            source.symlink_to(outside)
        target = base / (link_kind + ".zip")
        attempt = subprocess.run([sys.executable, str(checkout / "scripts/package.py"), str(target)],
                                 capture_output=True, timeout=15)
        assert attempt.returncode != 0, f"packaging accepted {link_kind}"
        assert not target.exists()
        assert outside.read_bytes() == b"fictional private material"
        source.unlink()
        source.write_bytes(initial)
    spec = importlib.util.spec_from_file_location("package_candidate", checkout / "scripts/package.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    for operation in ("append", "replace"):
        if operation == "replace" and os.name != "posix":
            continue
        actual_fstat = os.fstat
        identity = source.stat()
        changed = False
        def mutate(fd):
            global changed
            info = actual_fstat(fd)
            if not changed and os.path.samestat(info, identity):
                changed = True
                if operation == "append":
                    with source.open("ab") as stream:
                        stream.write(b" changed")
                else:
                    replacement = base / "replacement.md"
                    replacement.write_bytes(b"fictional replacement")
                    replacement.replace(source)
            return info
        destination = base / (operation + ".zip")
        with patch.object(module.os, "fstat", side_effect=mutate):
            try:
                module.build(destination)
            except ValueError as error:
                assert "source changed" in str(error)
            else:
                raise AssertionError("packaging accepted a changed source")
        assert changed and not destination.exists()
        source.write_bytes(initial)
    # Oversized and changed-after-read sources must never publish a package.
    source.write_bytes(b"x" * 2_000_000)
    boundary = base / "boundary.zip"
    module.build(boundary)
    with ZipFile(boundary) as archive:
        assert len(archive.read("README.md")) == 2_000_000
    source.write_bytes(b"x" * 2_000_001)
    oversized = base / "oversized.zip"
    attempt = subprocess.run([sys.executable, str(checkout / "scripts/package.py"), str(oversized)],
                             capture_output=True, timeout=15)
    assert attempt.returncode != 0 and not oversized.exists(), "oversized source published"
    source.write_bytes(initial)
    real_read = module.read_source
    mutated = False
    def change_previous(path):
        global mutated
        data = real_read(path)
        if path.name == "package.json":
            source.write_bytes(initial + b" changed after read")
            mutated = True
        return data
    target = base / "late-change.zip"
    with patch.object(module, "read_source", side_effect=change_previous):
        try:
            module.build(target)
        except ValueError:
            pass
        else:
            raise AssertionError("packaging accepted a previously read source changed")
    assert mutated and not target.exists()
    source.write_bytes(initial)
    # An existing destination remains untouched even after archive construction.
    existing = base / "existing.zip"
    existing.write_bytes(b"previous")
    try:
        module.build(existing)
    except FileExistsError:
        pass
    else:
        raise AssertionError("packaging overwrote destination")
    assert existing.read_bytes() == b"previous"
    assert not list(base.glob(".warranty-package-*.tmp"))
    # Simulate a failure mid-archive; no partial package may be published.
    interrupted = base / "interrupted.zip"
    with patch.object(module.ZipFile, "writestr", side_effect=OSError("simulated write failure")):
        try:
            module.build(interrupted)
        except OSError:
            pass
        else:
            raise AssertionError("packaging ignored write failure")
    assert not interrupted.exists()
    assert not list(base.glob(".warranty-package-*.tmp"))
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
    assert json.loads(cli("summary", "--as-of", "2026-12-01", "--json",
                          "--expires-between", "2026-12-31", "2026-12-31"))["total"] == 1
    assert json.loads(cli("summary", "--as-of", "2026-12-01", "--json",
                          "--expires-between", "2027-01-01", "2027-01-01"))["total"] == 0
    assert json.loads(cli("summary", "--as-of", "2026-12-01", "--by-month-json")) == [
        {"mes": "2026-12", "total": 1, "active": 1, "expiring": 1, "expired": 0}]
    assert json.loads(cli("summary", "--as-of", "2026-12-01", "--receipt-coverage-json")) == {
        "total": 1, "attached": 1, "missing": 0, "byStatus": {
            "expired": {"attached": 0, "missing": 0},
            "expiring": {"attached": 1, "missing": 0},
            "valid": {"attached": 0, "missing": 0}}}
    assert catalog.read_bytes() == original
    ambiguous = original.replace(b'"priceCents": 100', b'"priceCents": 200, "priceCents": 100')
    assert ambiguous != original
    catalog.write_bytes(ambiguous)
    for args in (("validate",), ("export-csv",), ("edit", "sample", "seller", "Nova Loja")):
        attempt = subprocess.run(["node", "src/cli.js", *args], cwd=extracted,
                                 env={**os.environ, "GX_WARRANTY_CATALOG": str(catalog)},
                                 capture_output=True, text=True, timeout=15)
        assert attempt.returncode == 1 and attempt.stdout == ""
        assert "campos JSON duplicados" in attempt.stderr
        assert catalog.read_bytes() == ambiguous
    catalog.write_bytes(original)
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
    print("Verified manifest, rejected source aliases/changes, and isolated CLI backup/recovery with synthetic receipt")
