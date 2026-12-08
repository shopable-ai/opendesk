"""Prepare a Windows x64 offline console without starting files from the sample."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from email.parser import BytesParser
import hashlib
import json
from pathlib import Path, PurePosixPath
import shutil
import struct
from tempfile import TemporaryDirectory
from urllib.request import urlopen
from zipfile import ZipFile


HERE = Path(__file__).resolve().parent
PROJECT = HERE.parent
WORK = PROJECT.parents[2] / ".runtime/analysis/jingjing-windows"
SAMPLE = PROJECT / "京京助手安装程序.exe"
SAMPLE_SHA256 = "e4c995dcc7cd7a7bfc7f3adb2a1c289c262147ae53410d08bfb081311ae78bb0"
RESOURCES = {"icon.ico", "logo.png"}
EXCLUDED = {"settings.json", "WeChatSetup_x86_3.9.12.exe"}
SITE = "python/Lib/site-packages/"
CONSOLE_FILES = {"app.py", "index.html"}


def record(path):
    with path.open("rb") as file:
        return {"bytes": path.stat().st_size, "sha256": hashlib.file_digest(file, "sha256").hexdigest()}


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8", newline="\n")


def download(cache, item):
    path = cache / item["file"]
    if not path.exists():
        with TemporaryDirectory(dir=cache) as tmp:
            candidate = Path(tmp) / path.name
            with urlopen(item["url"], timeout=45) as response, candidate.open("wb") as file:
                shutil.copyfileobj(response, file)
            if record(candidate)["sha256"] != item["sha256"]:
                raise ValueError(f"Download digest mismatch: {path.name}")
            candidate.replace(path)
    if record(path)["sha256"] != item["sha256"]:
        raise ValueError(f"Cached digest mismatch: {path}")
    return path


def expand_locked_archive(path, destination):
    names = set()
    with ZipFile(path) as archive:
        for entry in archive.infolist():
            name = entry.filename
            parts = PurePosixPath(name).parts
            if not parts or name.startswith("/") or "\\" in name or ":" in name or ".." in parts:
                raise ValueError(f"Unsafe dependency archive path: {name}")
            target = destination.joinpath(*parts)
            if entry.is_dir():
                target.mkdir(parents=True, exist_ok=True)
                continue
            key = target.as_posix().casefold()
            if key in names:
                raise ValueError(f"Duplicate dependency archive path: {name}")
            names.add(key)
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(entry) as source, target.open("xb") as output:
                shutil.copyfileobj(source, output)


def sample_inventory(destination, sample_record):
    manifest = json.loads((PROJECT / "source-manifest.json").read_text(encoding="utf-8"))
    source = PROJECT / "source"
    actual = {path.relative_to(source).as_posix() for path in source.rglob("*") if path.is_file()}
    if actual != manifest.keys():
        raise ValueError("Source archive and manifest have different file sets")

    entries = {}
    distributions = {}
    with ZipFile(SAMPLE) as archive:
        positions = archive.infolist()
        names = {entry.filename.replace("\\", "/"): entry for entry in positions}
        outside_runtime = {name for name, entry in names.items() if not name.startswith("python/") and not name.endswith("/")}
        if len(positions) != len(names) or outside_runtime != manifest.keys() | RESOURCES | EXCLUDED:
            raise ValueError("Unexpected sample payload file set")
        for name in sorted(outside_runtime):
            with archive.open(names[name]) as file:
                info = {"bytes": names[name].file_size, "sha256": hashlib.file_digest(file, "sha256").hexdigest()}
            if name in manifest:
                if info != manifest[name] or info != record(source / name):
                    raise ValueError(f"Archived source differs from payload: {name}")
                if name in CONSOLE_FILES:
                    shutil.copyfile(source / name, destination / name)
                kind = "first-party archive"
            elif name in RESOURCES:
                (destination / name).write_bytes(archive.read(names[name]))
                kind = "static resource"
            else:
                kind = "excluded sample data" if name == "settings.json" else "excluded third-party installer"
            entries[name] = info | {"kind": kind, "included": name in CONSOLE_FILES | RESOURCES}

        for name, entry in sorted(names.items()):
            if name.startswith(SITE) and name.endswith(".dist-info/METADATA"):
                data = archive.read(entry)
                meta = BytesParser().parsebytes(data)
                distributions[name] = {"name": meta["Name"], "version": meta["Version"],
                                       "sha256": hashlib.sha256(data).hexdigest()}
        empty_dirs = sorted(name for name in ("knowledge/", "memory/", "music/") if name in names)

    return {"sample": {"file": SAMPLE.name, **sample_record}, "first_party_and_top_level_payload": entries,
            "empty_state_directories": empty_dirs, "bundled_distribution_metadata": distributions}


def build(destination, cache):
    sample_record = record(SAMPLE)
    if sample_record["sha256"] != SAMPLE_SHA256:
        raise ValueError("Unexpected sample digest")

    lock = json.loads((HERE / "dependencies.json").read_text(encoding="utf-8"))
    with ThreadPoolExecutor(max_workers=4) as pool:
        runtime, *wheels = pool.map(lambda item: download(cache, item), [lock["runtime"], *lock["wheels"]])

    python_dir = destination / "python"
    expand_locked_archive(runtime, python_dir)
    pth = python_dir / "python312._pth"
    if pth.read_text(encoding="utf-8").split()[:2] != ["python312.zip", "."]:
        raise ValueError("Unexpected Python path setup")
    pth.write_bytes(b"python312.zip\r\n.\r\n../vendor\r\n")
    executable = (python_dir / "python.exe").read_bytes()
    pe_offset, = struct.unpack_from("<I", executable, 0x3C)
    if executable[:2] != b"MZ" or executable[pe_offset:pe_offset + 6] != b"PE\0\0\x64\x86":
        raise ValueError("Windows Python is not a PE x64 executable")

    for wheel in wheels:
        expand_locked_archive(wheel, destination / "vendor")
    shutil.copyfile(HERE / "launch.py", destination / "launch.py")
    (destination / "start-console.cmd").write_bytes(
        b'@echo off\r\n"%~dp0python\\python.exe" -I -B -X utf8 "%~dp0launch.py"\r\nexit /b %errorlevel%\r\n'
    )
    write_json(destination / "settings.json", {"api_keys": [], "active_key": 0})
    (destination / "knowledge").mkdir()
    (destination / "music").mkdir()
    write_json(destination / "archive-input.json", sample_inventory(destination, sample_record))
    files = {path.relative_to(destination).as_posix(): record(path) for path in sorted(destination.rglob("*"))
             if path.is_file()}
    write_json(destination / "console-manifest.json", {
        "target": "Windows x64 loopback console with offline adapters",
        "inputs": lock,
        "entrypoint": "start-console.cmd",
        "loaded_python_source": "app.py",
        "files": files,
    })


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-name", default="console", help=f"New subdirectory in {WORK}")
    args = parser.parse_args()
    name = args.output_name
    if not name or not all(c.isascii() and (c.isalnum() or c in "-_") for c in name):
        parser.error("output name must contain only ASCII letters, digits, hyphens or underscores")
    destination = WORK / name
    cache = WORK / "upstream"
    cache.mkdir(parents=True, exist_ok=True)
    if destination.exists():
        parser.error(f"Output exists; choose another --output-name: {destination}")
    with TemporaryDirectory(prefix="prepare-", dir=WORK) as tmp:
        staging = Path(tmp) / "console"
        staging.mkdir()
        build(staging, cache)
        staging.rename(destination)
    print(destination)


if __name__ == "__main__":
    main()
