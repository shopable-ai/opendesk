"""Validate the explicit macOS ledger binding and fingerprint local fixture tools."""

import hashlib
import json
import os
from pathlib import Path
import re
import stat


LEDGER_ENV = 'OPENDESK_ESP32_HID_LEDGER'
DEVICE_ENV = 'OPENDESK_ESP32_HID_LEDGER_DEVICE'
INODE_ENV = 'OPENDESK_ESP32_HID_LEDGER_INODE'


def sha256(path):
    with path.open('rb') as stream:
        digest = hashlib.sha256()
        while chunk := stream.read(1024 * 1024):
            digest.update(chunk)
        return digest.hexdigest()


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def write_json(path, value):
    pending = path.with_suffix('.tmp')
    pending.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    pending.replace(path)


def toolchain(probe):
    sdk = Path(probe(['/usr/bin/xcrun', '--show-sdk-path']).strip()).resolve(strict=True)
    tools = {}
    for name in ('clang', 'swiftc', 'swift-frontend'):
        path = Path(probe(['/usr/bin/xcrun', '--find', name]).strip()).resolve(strict=True)
        resolved = path.stat()
        tools[name] = {'path': str(path), 'size': resolved.st_size, 'mtimeNs': resolved.st_mtime_ns}
    return {'sdk': str(sdk), 'sdkSettingsSHA256': sha256(sdk / 'SDKSettings.json'), 'tools': tools,
            'architecture': os.uname().machine,
            'environment': {name: os.environ.get(name) for name in (
                'DEVELOPER_DIR', 'SDKROOT', 'TOOLCHAINS', 'MACOSX_DEPLOYMENT_TARGET', 'CPATH',
                'C_INCLUDE_PATH', 'OBJC_INCLUDE_PATH', 'CPLUS_INCLUDE_PATH', 'OBJCPLUS_INCLUDE_PATH', 'LIBRARY_PATH',
                'COMPILER_PATH', 'CLANG_CONFIG_FILE_SYSTEM_DIR', 'CLANG_CONFIG_FILE_USER_DIR')}}


def current_ledger(env):
    ledger = Path(env.get(LEDGER_ENV, ''))
    pins = [env.get(key, '') for key in (DEVICE_ENV, INODE_ENV)]
    if not ledger.is_absolute() or any(not re.fullmatch(r'[0-9]{1,20}', pin) for pin in pins):
        raise RuntimeError(f'Set {LEDGER_ENV} to the absolute existing C2 ledger path and set '
                           f'{DEVICE_ENV} and {INODE_ENV} to its verified decimal device and inode')
    identity = ledger.lstat()
    if (not stat.S_ISREG(identity.st_mode) or identity.st_uid != os.getuid() or identity.st_mode & 0o077 or
            identity.st_nlink != 1 or (identity.st_dev, identity.st_ino) != tuple(map(int, pins))):
        raise RuntimeError('C2 sequence ledger identity or permissions changed; preserve the original file')
    return {'path': str(ledger), 'device': identity.st_dev, 'inode': identity.st_ino}
