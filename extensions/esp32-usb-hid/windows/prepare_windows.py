#!/usr/bin/env python3
"""Build a Windows x64 Native Extension V1 bundle without opening any device."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile

SOURCE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(SOURCE.parent))
from prepare import PROTOCOL, PROTOCOL_DIGESTS, ROOT, WORK, digest

NATIVE = ROOT / 'internal/esp32usbhid'
NATIVE_SOURCES = {'guard_windows.c', 'hid_windows.h', 'ledger_windows.c', 'usb_windows.c'}


def pe_machine(path):
    with path.open('rb') as pe:
        if pe.read(2) != b'MZ':
            raise ValueError(f'{path} is missing the DOS signature')
        pe.seek(0x3c)
        pe.seek(struct.unpack('<I', pe.read(4))[0])
        if pe.read(4) != b'PE\0\0':
            raise ValueError(f'{path} is missing the PE signature')
        return struct.unpack('<H', pe.read(2))[0]


def prepare(args):
    for name, sha in PROTOCOL_DIGESTS.items():
        if digest(args.protocol / name) != sha:
            raise ValueError(f'unexpected C2 protocol source: {name}')
    out = args.output.resolve()
    if args.output.is_symlink() or out.exists():
        raise ValueError('choose an unused portable output directory')
    if args.fixture and not args.runtime:
        raise ValueError('--fixture requires --runtime')
    out.parent.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((SOURCE.parent / 'extension.json').read_bytes())
    manifest['executable'] = 'bin/esp32-usb-hid.exe'
    with tempfile.TemporaryDirectory(prefix='esp32-windows-', dir=out.parent) as scratch:
        staging = Path(scratch)
        src = staging / 'source'
        output = staging / 'portable'
        src.mkdir()
        for path in SOURCE.iterdir():
            if path.suffix == '.go' and not path.name.endswith('_test.go'):
                shutil.copyfile(path, src / path.name)
        for name in NATIVE_SOURCES:
            shutil.copyfile(NATIVE / name, src / name)
        for name in PROTOCOL_DIGESTS:
            shutil.copyfile(args.protocol / name, src / name)
        bundle = output / 'native-extensions' / manifest['id']
        executable = bundle / manifest['executable']
        (bundle / 'types').mkdir(parents=True)
        executable.parent.mkdir()
        env = {**os.environ, 'GOOS': 'windows', 'GOARCH': 'amd64', 'CGO_ENABLED': '1', 'CC': args.cc,
               'GO111MODULE': 'off', 'GOTOOLCHAIN': 'local'}
        subprocess.run([args.go, 'build', '-trimpath', '-ldflags=-buildid=', '-o', executable, '.'], cwd=src, env=env, check=True)
        machine = pe_machine(executable)
        if machine != 0x8664:
            raise ValueError(f'unexpected PE machine ID {machine:#06x}')
        manifest['executableSha256'] = digest(executable)
        (bundle / 'extension.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
        shutil.copyfile(SOURCE.parent / 'types' / 'index.d.ts', bundle / 'types' / 'index.d.ts')
        archive = output / f"esp32-usb-hid-{manifest['version']}-windows-x64.zip"
        with ZipFile(archive, 'w', ZIP_DEFLATED) as zipped:
            for path in sorted(bundle.rglob('*')):
                if path.is_file():
                    zipped.write(path, path.relative_to(output).as_posix())
        with ZipFile(archive) as zipped:
            if zipped.testzip() is not None or hashlib.sha256(zipped.read(executable.relative_to(output).as_posix())).hexdigest() != manifest['executableSha256']:
                raise ValueError('archive validation failed')
        provenance = {
            'target': 'windows/amd64', 'peMachine': f'{machine:#06x}', 'archive': archive.name,
            'archiveSHA256': digest(archive), 'extensionVersion': manifest['version'],
            'extensionSHA256': manifest['executableSha256'], 'protocolSHA256': PROTOCOL_DIGESTS,
            'typesSHA256': digest(bundle / 'types' / 'index.d.ts'),
            'unsignedDriverInfSHA256': digest(SOURCE / 'driver_windows.inf'),
            'sourceSHA256': {path.name: digest(path) for path in sorted(src.iterdir()) if path.name not in PROTOCOL_DIGESTS},
        }
        if args.runtime:
            if pe_machine(args.runtime) != machine:
                raise ValueError('OpenDesk Runtime must be a Windows x64 PE executable')
            runtime = output / 'opendesk.exe'
            status = output / 'status.js'
            shutil.copyfile(args.runtime, runtime)
            shutil.copyfile(ROOT / 'examples/esp32-usb-hid/status.js', status)
            guide = output / 'README.md'
            shutil.copyfile(SOURCE / 'portable-readme.md', guide)
            portable = output / f"opendesk-esp32-usb-hid-{manifest['version']}-windows-x64.zip"
            files = [runtime, status, guide, *(path for path in sorted(bundle.rglob('*')) if path.is_file())]
            if args.fixture:
                if pe_machine(args.fixture) != machine:
                    raise ValueError('draft fixture must be a Windows x64 PE executable')
                fixture = output / 'draft-fixture.exe'
                shutil.copyfile(args.fixture, fixture)
                files.append(fixture)
                example = Path('examples/esp32-usb-hid/windows')
                (output / example).mkdir(parents=True)
                for name in ('draft.js', 'run.py'):
                    destination = output / example / name
                    shutil.copyfile(ROOT / example / name, destination)
                    files.append(destination)
            hashes = {path.relative_to(output).as_posix(): digest(path) for path in files}
            with ZipFile(portable, 'w', ZIP_DEFLATED) as zipped:
                for path in files:
                    zipped.write(path, path.relative_to(output).as_posix())
            with ZipFile(portable) as zipped:
                if (zipped.testzip() is not None or zipped.namelist() != list(hashes) or
                        any(hashlib.sha256(zipped.read(name)).hexdigest() != value for name, value in hashes.items())):
                    raise ValueError('portable OpenDesk archive validation failed')
            provenance['portable'] = {'archive': portable.name, 'sha256': digest(portable), 'files': hashes}
            archive = portable
        (output / 'build.json').write_text(json.dumps(provenance, indent=2) + '\n', encoding='utf-8')
        output.rename(out)
        print(out / archive.name)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--go', default='go', help='Go executable, absolute if outside PATH')
    parser.add_argument('--cc', required=True, help='Windows x64 cross C compiler command with target flags')
    parser.add_argument('--output', type=Path, default=WORK / 'windows-x64')
    parser.add_argument('--protocol', type=Path, default=PROTOCOL, help='directory containing the pinned C2 codec')
    parser.add_argument('--runtime', type=Path, help='verified Windows x64 OpenDesk CLI to include with the bundle')
    parser.add_argument('--fixture', type=Path, help='verified Windows x64 draft fixture to include with the Runtime')
    prepare(parser.parse_args())
