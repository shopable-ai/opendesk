#!/usr/bin/env python3
"""Exercise TimeReview through the signed OpenDesk product's tray on macOS."""
import argparse
from contextlib import ExitStack
import fcntl
import json
import math
import os
from pathlib import Path
import plistlib
import signal
import subprocess
import sys
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile

sys.dont_write_bytecode = True
from run import App, EVIDENCE, HERE, PACKAGE, ROOT, business_scenario, digest, logout, tray_scenario, webpage, write
from receiver import Receiver, await_value, ensure

VOLUME = ROOT / '.runtime/build/timereview-host-volume'
DEFAULT_PRODUCT = VOLUME / 'official/OpenDesk.app/Contents/MacOS/opendesk'
CATALOG_TOOL = HERE / 'tools/catalogfixture'
PRODUCT_ID = 'com.opendesk.desktop'
TIMEREVIEW_ID = 'com.opendesk.timereview.dev'


class LinkedProcess:
    """A child reaped by the product. Its exit status is unavailable to this runner."""

    def __init__(self, identity, read_identity):
        self.identity = identity
        self.read_identity = read_identity
        self.pid = identity['pid']

    def alive(self):
        current = self.read_identity(self.pid)
        return current is not None and (current['birth'], current['executable']) == (
            self.identity['birth'], self.identity['executable'])

    def poll(self):
        # The shared App methods compare only with None. Exit code is unknown.
        return None if self.alive() else 'reaped-by-product'

    def wait_gone(self, timeout):
        await_value(f'PID {self.pid} did not exit', lambda: not self.alive(), timeout)

    def signal(self, signum):
        if self.alive():
            try:
                os.kill(self.pid, signum)
            except ProcessLookupError:
                pass


class ProductApp(App):
    def __init__(self, run, runtime, runtime_home):
        runtime = runtime.resolve(strict=True)
        ensure(runtime.name == 'opendesk' and runtime.parent.name == 'MacOS' and
               runtime.parent.parent.name == 'Contents', 'expected the signed product Contents/MacOS/opendesk')
        contents = runtime.parent.parent
        super().__init__(run, contents / 'Helpers/opendesk-linked-app', runtime_home)
        self.product = runtime
        self.product_proc = None
        self.product_identity = None
        self.catalog = run / 'catalog'
        self.catalog.mkdir()
        self.data = runtime_home.resolve(strict=True) / '.opendesk/apps' / TIMEREVIEW_ID
        self.profile = self.data / 'timereview'
        self.profile.mkdir(parents=True)
        self.manager_ax = run / 'manager-ax'
        self.product_labels = json.loads((ROOT / 'apps/opendesk/locales/zh-CN.json').read_text())
        locale_dir = runtime_home / 'Library/Application Support/OpenDesk'
        locale_dir.mkdir(parents=True)
        write(locale_dir / 'preferences.json', {'localePreference': 'zh-CN'})
        (self.catalog / 'window-flow-runner').write_text('0')

        tmp = run / 'tmp'
        tmp.mkdir()
        module_cache = run / 'swift-modules'
        module_cache.mkdir()
        self.env.update(TMPDIR=str(tmp), GOTMPDIR=str(tmp), CLANG_MODULE_CACHE_PATH=str(module_cache),
                        OPENDESK_APP_DATA_DIR=str(self.data))
        if (VOLUME / 'cache').is_dir():
            self.env['GOCACHE'] = str(VOLUME / 'cache')
        self.product_env = {key: value for key, value in os.environ.items()
                            if key in ('PATH', 'USER', 'LOGNAME', 'LANG', 'SHELL') or key.startswith('LC_')}
        self.product_env.update(HOME=str(runtime_home), TMPDIR=str(tmp), OPENDESK_APP_DATA_DIR=str(self.catalog))
        self.deployed = None

    def prepare(self):
        super().prepare()
        source = self.bundle / 'Contents/Resources/AppMode'
        manifest = json.loads((source / 'opendesk.app.json').read_text())
        ensure(manifest['id'] == PRODUCT_ID and manifest['singleInstance'], 'expected the signed OpenDesk product package')
        codesign = self.command('/usr/bin/codesign', '-dv', '--verbose=4', self.bundle).stderr.splitlines()
        signature = dict(line.split('=', 1) for line in codesign if line.startswith(('Identifier=', 'TeamIdentifier=', 'CDHash=')))
        ensure(signature.get('TeamIdentifier') not in (None, 'not set'), 'expected a product bundle with a team signature')
        self.command('/usr/bin/xcrun', 'swiftc', CATALOG_TOOL / 'manager.swift', '-o', self.manager_ax, timeout=120)
        host = self.bundle / 'Contents/Helpers/OpenDesk UI.app/Contents/MacOS/opendesk-ui-host'
        archive = self.run / 'TimeReview.zip'
        with ZipFile(archive, 'w', ZIP_DEFLATED) as package:
            for path in sorted(self.stage.rglob('*')):
                if path.is_file():
                    package.write(path, path.relative_to(self.stage))
        catalog = json.loads(self.command('go', 'run', '-mod=readonly', './tests/timereview-tray/tools/catalogfixture',
                                          self.catalog, archive, timeout=240).stdout)
        self.deployed = Path(catalog['root']).resolve(strict=True)
        self.deployed_hashes = {str(path.relative_to(self.stage)): digest(path)
                                for path in sorted(self.stage.rglob('*')) if path.is_file()}
        self.verify_deployed()
        plist = plistlib.loads((self.bundle / 'Contents/Info.plist').read_bytes())
        write(self.run / 'product-provenance.json', {
            'bundle': str(self.bundle), 'bundleVersion': plist.get('CFBundleShortVersionString'),
            'signature': signature, 'catalog': catalog, 'archiveSha256': digest(archive),
            'buildSha256': {str(path): digest(path) for path in (
                self.product, self.executable, host, source / manifest['entry'],
                Path(__file__), CATALOG_TOOL / 'main.go', CATALOG_TOOL / 'manager.swift')},
            'deployedSha256': self.deployed_hashes,
        })

    def verify_deployed(self):
        for name, sha in self.deployed_hashes.items():
            actual = self.deployed / name
            original = self.stage / name if name == 'bin/timereview-helper' else PACKAGE / name
            ensure(digest(actual) == sha == digest(original), f'deployed package file changed: {name}')

    def identity(self, pid):
        result = self.command(self.manager_ax, 'identity', pid, allow_failure=True)
        return json.loads(result.stdout) if result.returncode == 0 else None

    def write_ax(self, directory, name, receipt):
        write(directory / f'{name}.json', receipt)

    def product_tray(self, mode, *labels, optional=False):
        ensure(self.product_proc.poll() is None and self.identity(self.product_proc.pid) == self.product_identity,
               'the owned OpenDesk product exited or changed identity')
        result = self.command(self.ax, self.product_proc.pid, self.product, mode, *labels, allow_failure=optional)
        return json.loads(result.stdout) if result.returncode == 0 else None

    def manager(self, mode, text):
        result = self.command(self.manager_ax, mode, self.product_proc.pid, self.product,
                              self.product_identity['birth'], self.product_labels['menu.linkApps.wizard.manageTitle'],
                              text, allow_failure=True)
        if mode == 'press' and result.returncode:
            raise RuntimeError(f'Manage Apps action outcome unconfirmed: {result.stdout.strip()} {result.stderr.strip()}')
        return json.loads(result.stdout) if result.returncode == 0 else None

    def capture(self, bounds, path):
        x, y = math.floor(bounds['x']), math.floor(bounds['y'])
        width = math.ceil(bounds['x'] + bounds['width']) - x
        height = math.ceil(bounds['y'] + bounds['height']) - y
        self.command('/usr/sbin/screencapture', '-x', f'-R{x},{y},{width},{height}', path)

    def launch_product(self):
        with (self.run / 'product.log').open('w') as log:
            # No flags: using -app would skip trusted bundled-product startup.
            self.product_proc = subprocess.Popen([self.product], cwd=self.run, env=self.product_env,
                                                 stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT)
        self.product_identity = await_value('cannot identify signed product process',
                                            lambda: self.identity(self.product_proc.pid))
        ensure(self.product_identity['executable'] == str(self.product), 'product process executable differs from candidate')
        write(self.run / 'product-process.json', self.product_identity)

    def linked_children(self):
        if not self.product_proc or self.product_proc.poll() is not None:
            return []
        result = self.command('/usr/bin/pgrep', '-P', self.product_proc.pid, allow_failure=True)
        found = []
        for pid in result.stdout.split():
            identity = self.identity(int(pid))
            if (identity and identity['parent'] == self.product_proc.pid and
                    identity['executable'] == str(self.executable)):
                found.append(LinkedProcess(identity, self.identity))
        return found

    def product_open(self, directory):
        directory.mkdir()
        if self.product_proc is None:
            self.launch_product()
        apps = self.product_labels['menu.linkApps.apps']
        manage = self.product_labels['menu.linkApps.manageApps']

        def locate():
            data = self.product_tray('list', optional=True)
            if data is None:
                return None
            root = data['items']
            group = self.menu_row(root, apps)
            submenu = group.get('children', []) if group else []
            if self.menu_row(submenu, 'TimeReview'):
                return [apps, 'TimeReview']
            if self.menu_row(root, 'TimeReview'):
                return ['TimeReview']
            if self.menu_row(submenu, manage):
                return [apps, manage]
            return None

        menu_labels = await_value('product TimeReview launch item is unavailable', locate, 25)
        opened = self.product_tray('open')
        self.write_ax(directory, 'product-menu-open', opened)
        self.capture(opened['bounds'], directory / 'product-menu.png')
        selected = self.product_tray('select', *menu_labels)
        ensure(selected.get('selected') == menu_labels[-1], 'AX did not select the product launch entry')
        self.write_ax(directory, 'product-menu-action', {**selected, 'path': menu_labels})
        if menu_labels[-1] == 'TimeReview':
            return menu_labels

        label = self.product_labels['menu.linkApps.wizard.manageOpen'] + ' · TimeReview'
        plan = await_value('cannot locate the TimeReview Open button', lambda: self.manager('plan', label))
        self.write_ax(directory, 'manage-open-target', plan)
        self.capture(plan['bounds'], directory / 'manage-apps.png')
        self.write_ax(directory, 'manage-open-action', self.manager('press', label))
        return [*menu_labels, label]

    @staticmethod
    def menu_row(rows, title):
        hits = [row for row in rows if row['title'] == title]
        ensure(len(hits) <= 1, f'ambiguous product menu title: {title}')
        return hits[0] if hits and hits[0]['enabled'] else None

    def close_manager(self, directory):
        accepted = self.product_labels['menu.linkApps.wizard.launchRequested']
        status = await_value('product did not acknowledge the manager launch', lambda: self.manager('status', accepted))
        self.write_ax(directory, 'manage-open-status', status)
        close = self.product_labels['menu.linkApps.wizard.manageClose']
        await_value('cannot locate the Manage Apps Close button', lambda: self.manager('plan', close))
        self.write_ax(directory, 'manage-close-action', self.manager('press', close))

    def spawn(self, label):
        ensure(not self.linked_children(), 'product already has a linked-app child')
        self.verify_deployed()
        directory = self.run / label
        menu_path = self.product_open(directory)

        def child():
            children = self.linked_children()
            ensure(len(children) <= 1, 'product spawned more than one linked-app child')
            return children[0] if children else None

        proc = await_value('no resident TimeReview linked-app child after product action', child, 25)
        self.proc = proc  # Own cleanup before checking argv and HOME.
        argv = self.command('/bin/ps', '-ww', '-p', proc.pid, '-o', 'command=').stdout.strip()
        ensure(argv == f'{self.executable} -app {self.deployed} -console-mode script', 'linked child did not load the registered release')
        # Keep the selected variables only. Never write the full process environment to disk.
        environment = self.command('/bin/ps', '-Eww', '-p', proc.pid, '-o', 'command=').stdout
        home = self.product_env['HOME']
        ensure(f'HOME={home}' in environment.split() and not any(
            pair.startswith('OPENDESK_APP_DATA_DIR=') for pair in environment.split()),
            'linked child did not retain isolated HOME or clear the parent app-data override')
        write(directory / 'linked-process.json', {**proc.identity, 'argv': argv, 'HOME': home,
                                                   'productDataOverrideInherited': False,
                                                   'profile': str(self.profile), 'deployed': str(self.deployed),
                                                   'menuPath': menu_path})
        if menu_path[-1] != 'TimeReview':
            self.close_manager(directory)
        self.mark('product menu launched the registered TimeReview release', path=menu_path, pid=proc.pid)
        return proc

    def tree(self, label):
        tree = json.loads(self.command(self.windows, self.proc.pid, self.executable).stdout)
        write(self.phase / (label + '.json'), tree)
        installed = (self.profile / 'bin/timereview-helper').resolve(strict=True)
        owners = []
        for process in tree['processes']:
            if process['executable'] != str(installed):
                continue
            argv = self.command('/bin/ps', '-ww', '-p', process['pid'], '-o', 'command=', allow_failure=True).stdout
            launch = f' serve --profile {self.profile} --runtime {self.executable} --package {self.deployed}'
            if argv.strip().endswith(launch):
                owners.append(process['pid'])
        ensure(len(owners) == 1 and not tree['windows'] and digest(installed) == digest(self.helper),
               'expected the deployed helper as one owner and zero visible TimeReview windows')
        return owners[0]

    def duplicate(self):
        owner = self.tree('before-duplicate')
        directory = self.run / 'duplicate'
        menu_path = self.product_open(directory)
        if menu_path[-1] != 'TimeReview':
            self.close_manager(directory)
        await_value('repeated menu click left an extra linked-app child', lambda: [
            child.identity for child in self.linked_children()] == [self.proc.identity], 12)
        ensure(self.tree('after-duplicate') == owner,
               'the repeated product click changed the Runtime or business owner')
        self.mark('product repeat-open retained one instance', path=menu_path, runtime=self.proc.pid, owner=owner,
                  secondaryExitCode='unavailable to runner')

    def quit(self):
        owner = self.tree('before-quit')
        owner_identity = self.identity(owner)
        ensure(owner_identity is not None, 'business owner exited before TimeReview Quit')
        self.click('tray.menu.quit')
        self.proc.wait_gone(15)
        await_value('business owner survived TimeReview Quit', lambda: self.identity(owner) != owner_identity, 10)
        ensure(not self.instance_socket.exists() and not (self.profile / 'bridge.sock').exists(),
               'TimeReview Quit left the instance or helper socket')
        for lock in ('bridge.lock', 'timereview-queue.sqlite.lock'):
            with (self.profile / lock).open('rb') as handle:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        self.mark('TimeReview tray Quit released the product child, owner and leases', runtime=self.proc.pid,
                  owner=owner, childExitCode='unavailable to runner')
        self.proc = None

    def quit_product(self):
        label = self.product_labels['menu.quit']
        await_value('product Quit row unavailable', lambda: any(
            row['title'] == label and row['enabled'] for row in
            (self.product_tray('list', optional=True) or {}).get('items', [])))
        self.product_tray('open')
        receipt = self.product_tray('select', label)
        ensure(receipt.get('selected') == label and self.product_proc.wait(timeout=15) == 0,
               'product menu Quit failed')
        write(self.run / 'product-quit.json', receipt)
        self.mark('OpenDesk product menu Quit exited normally', pid=self.product_proc.pid)

    def cleanup(self):
        # On failed or unknown input, never repeat it. Signal only the processes
        # inherited from this runner's signed product, and hold the HOME alias until they exit.
        children = {child.pid: child for child in self.linked_children()}
        if self.proc and self.proc.alive():
            children[self.proc.pid] = self.proc
        for child in children.values():
            child.signal(signal.SIGTERM)
            try:
                child.wait_gone(8)
            except TimeoutError:
                child.signal(signal.SIGKILL)
                child.wait_gone(5)
        if not self.product_proc or self.product_proc.poll() is not None:
            return
        self.product_proc.terminate()
        try:
            self.product_proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.product_proc.kill()
            self.product_proc.wait(timeout=5)


def report_scenario(app, receiver):
    for label, dashboard in (('hash-report', '/dashboard?outer=keep#/report?range=today'),
                             ('ordinary-report', '/dashboard?range=today')):
        receiver.configure(dashboard=dashboard)
        app.start(label)
        webpage(app, receiver, 'tray.menu.openReport', '/dashboard', label, ordinary_query=label == 'ordinary-report')
        if label == 'hash-report':
            app.duplicate()
        app.quit()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--runtime', type=Path, default=DEFAULT_PRODUCT, help='absolute signed product Contents/MacOS/opendesk')
    parser.add_argument('--evidence-dir', type=Path, default=VOLUME / 'live' if VOLUME.is_mount() else EVIDENCE)
    parser.add_argument('--mode', choices=('report', 'tray', 'business'), default='report')
    args = parser.parse_args()
    ensure(sys.platform == 'darwin' and args.runtime.is_absolute(), 'macOS and an absolute signed product executable are required')
    ensure(args.evidence_dir.resolve().is_relative_to((ROOT / '.runtime').resolve()),
           'evidence directory must be inside the repository .runtime')
    os.umask(0o077)
    args.evidence_dir.mkdir(parents=True, exist_ok=True)
    run = Path(tempfile.mkdtemp(dir=args.evidence_dir, prefix='product-entry-')).resolve()
    print(run, flush=True)
    result = {'status': 'running', 'entry': 'product-tray', 'mode': args.mode, 'evidence': str(run)}
    write(run / 'run.json', result)
    try:
        with ExitStack() as cleanup:
            alias = Path(cleanup.enter_context(tempfile.TemporaryDirectory(prefix='trp.', dir='/tmp'))) / 'h'
            home = run / 'home'
            home.mkdir()
            alias.symlink_to(home, target_is_directory=True)
            app = ProductApp(run, args.runtime, alias)
            app.prepare()
            receiver = Receiver(run, app.profile, 'X', app.fixture['accountId'])
            cleanup.callback(receiver.stop)
            cleanup.callback(app.cleanup)
            if args.mode == 'report':
                report_scenario(app, receiver)
            else:
                tray_scenario(app, receiver)
                if args.mode == 'business':
                    business_scenario(app, receiver, cleanup)
                else:
                    logout(app)
                    app.quit()
            ensure(not receiver.errors, f'receiver errors: {receiver.errors}')
            app.quit_product()
        result['status'] = 'passed'
    except BaseException as error:
        result.update(status='failed', error=f'{type(error).__name__}: {error}')
        raise
    finally:
        write(run / 'run.json', result)


if __name__ == '__main__':
    main()
