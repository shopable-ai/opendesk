#!/usr/bin/env python3
"""Build the C2 USB extension in a separate portable OpenDesk directory."""

import argparse
import hashlib
import json
import os
import plistlib
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile


SOURCE = Path(__file__).resolve().parent
ROOT = SOURCE.parents[1]
WORK = ROOT / '.runtime/tests/esp32-usb-hid'
NEIGHBOR = ROOT.parent / 'todo-user-vue'
PROTOCOL = NEIGHBOR / 'experiments/android-single-phone-hid/firmware/main'
LEDGER = NEIGHBOR / 'work/esp32s3-c2/20261016T142944Z/native-host/c2-usb-host.sequence'
RUNTIME = Path('/Applications/OpenDesk.app/Contents/MacOS/opendesk')
PROTOCOL_DIGESTS = {
    'hid_control_protocol.c': 'cdf05bd36a94d92f6227985120c64af3e037649491fbc3ec2edaf6a96e815580',
    'hid_control_protocol.h': '759517afb4a5c229b5c3505933f42abe8744792d249c8766d79838a16928f346',
}
SOURCE_FILES = ('extension.json', 'main.m', 'prepare.py', 'transport.c', 'transport.h', 'types/index.d.ts')
NATIVE_DIR = ROOT / 'internal/esp32usbhid'
NATIVE_FILES = ('transport_darwin.c', 'transport_darwin.h')


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def verify_ledger(ledger):
    # Linux is not a supported host. On macOS, open read-only for preparation.
    fd = os.open(ledger, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    with os.fdopen(fd, 'rb') as stream:
        identity = os.fstat(stream.fileno())
        contents = stream.read(12)
    if (not stat.S_ISREG(identity.st_mode) or identity.st_uid != os.getuid() or
            identity.st_mode & 0o077 or identity.st_nlink != 1 or
            not re.fullmatch(rb'[0-9]{10}\n', contents) or not 0 < int(contents) < 2**32):
        raise ValueError('expected the existing private C2 sequence ledger')
    return identity


def signing(phase, executable, app, bundle_id, source_app):
    policy = ROOT / 'scripts/macos_signing.sh'
    command = r'''set -e
source "$1"
macos_signing_load sign
[[ "$MACOS_SIGNING_MODE" == development ]]
if [[ "$3" == extension ]]; then
    macos_signing_verify_app "$6" "$5"
    macos_signing_sign_one "$2" org.opendesk.esp32-usb-hid
    codesign --verify --strict "$2"
else
    macos_signing_sign_one "$4" "$5"
    macos_signing_verify_app "$4" "$5"
fi
'''
    subprocess.run(['/bin/bash', '-c', command, 'esp32-signing', policy, executable, phase,
                    app, bundle_id, source_app], check=True)


def prepare(args):
    ledger = args.ledger.absolute()
    identity = verify_ledger(ledger)
    for name, expected in PROTOCOL_DIGESTS.items():
        if digest(args.protocol / name) != expected:
            raise ValueError('unexpected C2 protocol source: ' + name)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    if args.output.exists() or args.output.is_symlink():
        raise ValueError('choose an unused portable output directory')
    # Build and validate outside discovery, then publish the complete directory.
    with tempfile.TemporaryDirectory(prefix='prepare-', dir=args.output.parent) as temporary:
        staging = Path(temporary)
        portable = staging / 'portable'
        runtime = args.runtime.resolve(strict=True)
        source_app = runtime.parent.parent.parent
        app = bundle_id = None
        runtime_version = None
        source_seal = None
        if source_app.suffix == '.app' and runtime.parent.name == 'MacOS':
            app = portable / source_app.name
            info = plistlib.loads((source_app / 'Contents/Info.plist').read_bytes())
            bundle_id = info['CFBundleIdentifier']
            runtime_version = info['CFBundleShortVersionString']
            # Stage an independent bundle so the installed application stays sealed.
            portable.mkdir()
            subprocess.run(['/usr/bin/ditto', source_app, app], check=True)
            seal = Path('Contents/_CodeSignature/CodeResources')
            source_seal = digest(app / seal)
            if source_seal != digest(source_app / seal):
                raise RuntimeError('source app seal changed while staging the verification copy')
            runtime_target = app / runtime.relative_to(source_app)
            (portable / 'opendesk').symlink_to(runtime_target.relative_to(portable))
            resources = app / 'Contents/Resources'
            discovery = resources / 'NativeExtensions'
            if any(path.is_symlink() for path in (resources.parent, resources, discovery)):
                raise ValueError('staged app has a symlinked discovery path')
            bundle = discovery / 'org.opendesk.esp32-usb-hid'
            if bundle.is_symlink() or (bundle.exists() and not bundle.is_dir()):
                raise ValueError('staged app has an invalid existing ESP32 bundle')
            if bundle.is_dir():
                shutil.rmtree(bundle)
        else:
            portable.mkdir()
            runtime_target = portable / 'opendesk'
            shutil.copy2(runtime, runtime_target)
            subprocess.run(['/usr/bin/codesign', '--verify', '--strict', runtime_target], check=True)
            bundle = portable / 'native-extensions/org.opendesk.esp32-usb-hid'
        executable = bundle / 'bin/esp32-usb-hid'
        executable.parent.mkdir(parents=True)
        ledger_literal = ''.join('\\%03o' % byte for byte in os.fsencode(ledger))
        (staging / 'ledger-config.h').write_text(
            f'#define C2_LEDGER_PATH "{ledger_literal}"\n'
            f'#define C2_LEDGER_DEV {identity.st_dev}\n'
            f'#define C2_LEDGER_INO {identity.st_ino}ULL\n', encoding='ascii')
        compiler = ['xcrun', 'clang', '-O2', '-Wall', '-Wextra', '-Werror', '-Wno-deprecated-declarations', '-fobjc-arc']
        if args.fault_test:
            compiler.append('-DC2_TEST_FAULTS')
        subprocess.run([*compiler, '-I', staging, '-I', args.protocol,
                        '-framework', 'AppKit', '-framework', 'ApplicationServices', '-framework', 'Carbon',
                        '-framework', 'IOKit', SOURCE / 'main.m', SOURCE / 'transport.c',
                        args.protocol / 'hid_control_protocol.c', '-o', executable], check=True)
        if app:
            signing('extension', executable, app, bundle_id, source_app)
        manifest = json.loads((SOURCE / 'extension.json').read_bytes())
        manifest['executableSha256'] = digest(executable)
        (bundle / 'extension.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
        shutil.copytree(SOURCE / 'types', bundle / 'types')
        source_digest = digest(runtime)
        if digest(runtime_target) != source_digest:
            raise RuntimeError('runtime changed during staging')
        if app:
            signing('seal', executable, app, bundle_id, source_app)
            if digest(executable) != manifest['executableSha256']:
                raise RuntimeError('extension changed after manifest was sealed')
            if source_seal != digest(source_app / seal):
                raise RuntimeError('source app seal changed during preparation')
        copied_runtime = digest(runtime_target)
        (portable / 'provenance.json').write_text(json.dumps({
            'runtimeSource': str(runtime), 'sourceRuntimeSHA256': source_digest, 'runtimeSHA256': copied_runtime,
            'runtimeVersion': runtime_version,
            'sourceBundleSealSHA256': source_seal,
            'extensionSHA256': manifest['executableSha256'], 'extensionVersion': manifest['version'],
            'sourceSHA256': {name: digest(SOURCE / name) for name in SOURCE_FILES},
            'runtimeTransportSHA256': {name: digest(NATIVE_DIR / name) for name in NATIVE_FILES},
            'protocolSHA256': PROTOCOL_DIGESTS, 'ledgerDevice': identity.st_dev, 'ledgerInode': identity.st_ino,
            'testFaultsCompiled': args.fault_test,
        }, indent=2) + '\n', encoding='utf-8')
        portable.rename(args.output)
    print(args.output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--runtime', type=Path, default=RUNTIME)
    parser.add_argument('--protocol', type=Path, default=PROTOCOL)
    parser.add_argument('--ledger', type=Path, default=LEDGER)
    parser.add_argument('--output', type=Path)
    parser.add_argument('--fault-test', action='store_true', help=argparse.SUPPRESS)
    args = parser.parse_args()
    args.output = args.output or WORK / ('fault-portable' if args.fault_test else 'portable')
    try:
        prepare(args)
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as error:
        parser.exit(1, f'{error}\n')


if __name__ == '__main__':
    main()
