"""Verify the captured installer and archived sources without running the sample."""

import argparse
import ast
import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path
import struct
import subprocess
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1]
SAMPLE_SHA256 = "e4c995dcc7cd7a7bfc7f3adb2a1c289c262147ae53410d08bfb081311ae78bb0"
WHEEL_SHA256 = "0964e9b9d203d6e6b6686a84642958b429fa29f057cff60cdbcb6366c4c9d7cf"
STUB_SHA256 = "98536ceb275f99639fb7df0c468ac61c0c5c288ae58fb2165da3cb6084a49450"
IL_SHA256 = "26652f8a63300df72018d47ec335fc9b29127a8a053d3eb81b5890f69901dc01"
SITE = "python/Lib/site-packages/"


def verify_third_party_sources(z, names):
    source = ROOT / "third-party/wechatferry"
    for name in ("__init__.py", "client.py", "wxmsg.py", "wcf_pb2.py", "DISCLAIMER.md"):
        require((source / name).read_bytes() == z.read(names[SITE + "wcferry/" + name]),
                f"ZIP bytes differ for archived WeChatFerry {name}")
    print("wechatferry_sources_and_notice=5 exact")

    tree = ast.parse((source / "wcf_pb2.py").read_bytes())
    descriptor = next(node.args[0].value for node in ast.walk(tree)
                      if isinstance(node, ast.Call) and getattr(node.func, "attr", "") == "AddSerializedFile")
    # Each fixed enum entry contains name followed by field 2, its one-byte enum value.
    enums = {"FUNC_SEND_TXT": 0x20, "FUNC_ENABLE_RECV_TXT": 0x30, "FUNC_EXEC_DB_QUERY": 0x50}
    for name, value in enums.items():
        name_bytes = name.encode("ascii")
        entry = bytes([10, len(name_bytes)]) + name_bytes + bytes([16, value])
        require(entry in descriptor, f"Bundled Protobuf descriptor differs for {name}")
        print(f"descriptor {name}=0x{value:02x}")


class InlineScripts(HTMLParser):
    def __init__(self):
        super().__init__()
        self.scripts = []
        self.in_script = False

    def handle_starttag(self, tag, attrs):
        if tag == "script" and "src" not in dict(attrs):
            self.scripts.append("")
            self.in_script = True

    def handle_endtag(self, tag):
        if tag == "script":
            self.in_script = False

    def handle_data(self, data):
        if self.in_script:
            self.scripts[-1] += data


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha256(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def verify_sources(z, names):
    manifest = json.loads((ROOT / "source-manifest.json").read_text())
    source = ROOT / "source"
    archived = {p.relative_to(source).as_posix() for p in source.rglob("*") if p.is_file()}
    require(archived == manifest.keys(), "Source directory and manifest differ")
    # Remaining payload entries outside the bundled Python tree are known assets or inputs.
    excluded = {"settings.json", "icon.ico", "logo.png", "WeChatSetup_x86_3.9.12.exe"}
    payload = {p for p in names if not p.startswith("python/") and not p.endswith("/")}
    require(payload - excluded == archived, "Unexpected business payload inventory")
    python_files = []
    for path, record in sorted(manifest.items()):
        data = (source / path).read_bytes()
        require(len(data) == record["bytes"], f"Length mismatch for {path}")
        require(hashlib.sha256(data).hexdigest() == record["sha256"], f"Hash mismatch for {path}")
        require(data == z.read(names[path]), f"ZIP bytes differ for {path}")
        if path.endswith(".py"):
            ast.parse(data, filename=path, feature_version=(3, 12))
            python_files.append(path)

    parser = InlineScripts()
    parser.feed((source / "index.html").read_text(encoding="utf-8"))
    parser.close()
    require(len(parser.scripts) == 1 and parser.scripts[0].strip(), "Inline script missing")
    subprocess.run(["node", "--check"], input=parser.scripts[0], text=True, check=True)
    print(f"sources={len(archived)} exact; python_3.12_grammar={len(python_files)}; inline_js=1 syntax OK")


def verify_wheel(z, names, path):
    require(sha256(path) == WHEEL_SHA256, "PyPI wheel SHA-256 differs")
    differences = []
    with ZipFile(path) as wheel:
        for name in wheel.namelist():
            if name.endswith("/"):
                continue
            bundled = z.read(names[SITE + name])
            published = wheel.read(name)
            if bundled != published:
                differences.append(name)
            comparison = "exact" if bundled == published else "different"
            print(f"wheel {comparison}: {name} {hashlib.sha256(bundled).hexdigest()}")
            if name.endswith((".dll", ".exe")):
                verify_machine(bundled, 0x14C, name)
    require(differences == ["wcferry-39.6.0.0.dist-info/RECORD"], "Unexpected wheel differences")
    verify_machine(z.read(names["python/python.exe"]), 0x8664, "python/python.exe")


def verify_machine(data, expected, label):
    pe_offset, = struct.unpack_from("<I", data, 0x3C)
    require(data[:2] == b"MZ" and data[pe_offset:pe_offset + 4] == b"PE\0\0", f"Bad PE: {label}")
    machine, = struct.unpack_from("<H", data, pe_offset + 4)
    require(machine == expected, f"Unexpected PE machine: {label}")
    print(f"PE machine=0x{machine:04x}: {label}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("installer", type=Path)
    parser.add_argument("--wheel", type=Path, help="Optional locally saved official PyPI wheel")
    args = parser.parse_args()
    require(sha256(args.installer) == SAMPLE_SHA256, "Installer SHA-256 differs")
    with args.installer.open("rb") as file:
        size = file.seek(0, 2)
        file.seek(-8, 2)
        zip_bytes, = struct.unpack("<Q", file.read(8))
        start = size - 8 - zip_bytes
        require((size, start, zip_bytes) == (335375001, 13312, 335361681), "Unexpected layout")
        file.seek(0)
        require(hashlib.sha256(file.read(start)).hexdigest() == STUB_SHA256, "Managed stub hash differs")
        file.seek(start)
        require(file.read(4) == b"PK\x03\x04", "Missing ZIP local header at trailer-derived offset")
    require(sha256(ROOT / "installer/outer.raw.il") == IL_SHA256, "Archived stub IL hash differs")
    print(f"stub_sha256={STUB_SHA256}; archived_il_sha256={IL_SHA256}")

    with ZipFile(args.installer) as z:
        entries = z.infolist()
        names = {e.filename.replace("\\", "/"): e for e in entries}
        require(len(entries) == len(names) == 7317, "ZIP entry count or name collision")
        require(min(e.header_offset for e in entries) == start, "ZIP header offset mismatch")
        require(z.testzip() is None, "ZIP CRC check failed")
        print(f"sha256={SAMPLE_SHA256}; bytes={size}; zip_start={start}; zip_bytes={zip_bytes}; crc_entries={len(entries)}")
        verify_sources(z, names)
        verify_third_party_sources(z, names)
        if args.wheel:
            verify_wheel(z, names, args.wheel)


if __name__ == "__main__":
    main()
