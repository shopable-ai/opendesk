#!/usr/bin/env python3
"""From repo root: python3 tests/timereview-tray/run.py [--manual | --tray-only | --autostart-only | --windows-contract]."""
import argparse
from contextlib import ExitStack, contextmanager
from datetime import datetime, timedelta
import hashlib
import json
import math
import os
from pathlib import Path
import plistlib
import secrets
import shutil
import socket
import stat
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import parse_qs, urlsplit

if sys.platform == 'darwin':
    import fcntl

# Do not leave Python build artifacts beside the test sources.
sys.dont_write_bytecode = True
from receiver import Receiver, await_value, ensure, queue, single_form

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
PACKAGE = ROOT / 'apps/timereview'
FIXTURE = HERE.parent / 'timereview-migration/fixtures/deterministic.json'
EVIDENCE = ROOT / '.runtime/tests/timereview-migration'
DEFAULT_RUNTIME = ROOT / 'dist/development/opendesk'
SECOND = timedelta(seconds=1)
MINUTE = timedelta(minutes=1)
AUTOSTART_RETRYABLE = {'settings_save_failed', 'registration_failed', 'registration_missing', 'registration_stale'}


def write(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def digest(path):
    hash_value = hashlib.sha256()
    with path.open('rb') as source:
        for part in iter(lambda: source.read(1024 * 1024), b''):
            hash_value.update(part)
    return hash_value.hexdigest()


class CapturedBrowser:
    paths = {'/login', '/dashboard', '/common/pay', '/todo/task'}

    def __init__(self, app):
        self.app = app
        self.capture = app.profile / 'fixture-urls.ndjson'
        self.visited = 0

    def lines(self):
        if not self.capture.exists():
            return []
        return self.capture.read_text().splitlines(keepends=True)

    def latest(self, origin):
        lines = self.lines()
        if lines and not lines[-1].endswith('\n'):
            lines.pop()
        if lines:
            url = json.loads(lines[-1])['url']
            target = urlsplit(url)
            if f'{target.scheme}://{target.netloc}' == origin and target.path in self.paths:
                return len(lines), url

    def visit(self, receiver, path):
        def next_url():
            lines = self.lines()
            if len(lines) > self.visited and lines[self.visited].endswith('\n'):
                return json.loads(lines[self.visited])['url']

        url = await_value(f'no captured native URL for {path}', next_url)
        target = urlsplit(url)
        ensure(path in self.paths and target.scheme == 'http' and target.netloc == f'127.0.0.1:{receiver.port}' and
               target.path == path, f'native URL differed from the expected fixture origin or path {path}')
        if path == '/login':
            signin = urlsplit(target.fragment)
            query = parse_qs(signin.query)
            ensure(not target.query and signin.path == '/signin' and query.get('from') == ['exe'] and
                   len(query.get('ukeyPC', [])) == 1 and len(query.get('callback', [])) == 1 and
                   query.get('uiLocale') == [self.app.locale] and query.get('uiLocaleSource') == ['native'],
                   'captured login does not match the fixture contract')
        receipt = {'captureIndex': self.visited + 1, 'origin': receiver.origin, 'path': path,
                   'capture': str(self.capture)}
        self.app.mark('native URL captured ' + path, **receipt)
        result = subprocess.run(['node', str(HERE / 'visit_fixture_page.cjs')], input=url, cwd=ROOT,
                                env=self.app.env, text=True, capture_output=True, timeout=25)
        ensure(result.returncode == 0, f'headless fixture visit failed for {path}: {result.stderr.strip()}')
        self.visited += 1
        self.app.mark('headless JS beacon ' + path, **receipt, **json.loads(result.stdout))

    def assert_consumed(self):
        ensure(len(self.lines()) == self.visited, 'unexpected native browser launch request')


class App:
    def __init__(self, run, runtime, runtime_home, *, manual=False):
        self.run = run
        self.manual = manual
        self.entry = runtime.absolute()
        self.executable = runtime.resolve(strict=True)
        self.bundle = next(p for p in self.executable.parents if p.suffix == '.app')
        self.stage = run / 'stagedApp'
        self.data = run / 'data'
        self.profile = self.data / 'timereview'
        self.profile.mkdir(parents=True)
        self.helper = self.stage / 'bin/timereview-helper'
        self.ax = run / 'tray-ax'
        self.windows = run / 'windows'
        self.env = dict(os.environ, OPENDESK_APP_DATA_DIR=str(self.data))
        self.runtime_env = dict(self.env, HOME=str(runtime_home))
        self.instance_dir = runtime_home / 'Library/Caches/opendesk/app-instances'
        self.proc = None
        self.phase = None
        self.attempt = 0
        self.locale = None
        self.labels = {}
        self.fixture = json.loads(FIXTURE.read_text())
        self.ix = 0
        self.last_tick = None
        self.checks = []
        self.browser = None

    def command(self, *args, timeout=20, allow_failure=False):
        args = list(map(str, args))
        with (self.run / 'commands.jsonl').open('a') as out:
            out.write(json.dumps(args) + '\n')
        result = subprocess.run(args, cwd=ROOT, env=self.env, capture_output=True, text=True, timeout=timeout)
        if result.returncode and not allow_failure:
            raise RuntimeError(f'{Path(args[0]).name} {args[1:]} exited {result.returncode}: {result.stderr[-1500:]}')
        return result

    def prepare(self):
        shutil.copytree(PACKAGE, self.stage, ignore=shutil.ignore_patterns('*.go', '*.m', 'bin'))
        manifest = json.loads((self.stage / 'opendesk.app.json').read_text())
        ensure(manifest['entry'] == 'main.js' and manifest.get('singleInstance') and
               manifest['tray']['menuMode'] == 'custom', 'staged package is missing the TimeReview tray entry')
        self.app_key = hashlib.sha256(manifest['id'].encode()).hexdigest()
        self.instance_lock = self.instance_dir / (self.app_key + '.lock')
        self.instance_socket = self.instance_dir / (self.app_key[:32] + '.sock')
        self.instance_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        probe_path = self.instance_dir / (secrets.token_hex(16) + '.sock')
        with socket.socket(socket.AF_UNIX) as probe:
            probe.bind(str(probe_path))
            try:
                probe.listen()
            finally:
                probe_path.unlink()
        self.labels = {locale: json.loads((self.stage / f'assets/locales/{locale}.json').read_text())
                       for locale in ('zh-CN', 'en')}
        self.command('/usr/bin/codesign', '--verify', '--deep', '--strict', self.bundle, timeout=90)
        permission_args = () if self.manual else ('--feature', 'desktop-automation')
        permissions = json.loads(self.command(self.entry, 'permissions', 'status', '--json',
                                              *permission_args).stdout)
        write(self.run / 'permissions.json', permissions)
        if not self.manual:
            ensure(all(p['status'] in ('granted', 'not_required') for p in permissions['permissions']
                       if p['requirement'] == 'required'), 'runtime permission preflight failed')
        self.command(ROOT / 'scripts/build_timereview_helper.sh', '--fixture', self.helper, timeout=240)
        if not self.manual:
            for name, executable in [('tray.swift', self.ax), ('windows.swift', self.windows)]:
                self.command('/usr/bin/xcrun', 'swiftc', HERE / name, '-o', executable, timeout=120)
        self.command(self.entry, 'app', 'validate', self.stage)
        staged = {str(p.relative_to(self.stage)): digest(p) for p in sorted(self.stage.rglob('*')) if p.is_file()}
        ensure(all(digest(PACKAGE / path) == sha for path, sha in staged.items() if path != 'bin/timereview-helper'),
               'staged app differs from current production source')
        sources = [FIXTURE, Path(__file__), HERE / 'receiver.py', HERE / 'tray.swift', HERE / 'windows.swift', self.executable]
        ui_host = self.bundle / 'Contents/Helpers/OpenDesk UI.app/Contents/MacOS/opendesk-ui-host'
        if self.browser:
            sources.extend([HERE / 'visit_fixture_page.cjs', PACKAGE / 'native/bridge/fixture.go'])
            ensure(ui_host.is_file(), 'expected the companion UI host in the diagnostic bundle')
        components = {}
        for binary in (self.executable, ui_host):
            if binary.is_file():
                components[str(binary)] = {'sha256': digest(binary), 'mtime': binary.stat().st_mtime,
                                           'signature': self.command('/usr/bin/codesign', '-dv', '--verbose=4',
                                                                     binary).stderr}
        helper_build = self.command('go', 'version', '-m', self.helper).stdout
        ensure('-tags=timereview_fixture' in helper_build, 'expected isolated helper build tag')
        write(self.run / 'provenance.json', {'launch': str(self.entry), 'bundle': str(self.bundle), 'cwd': str(ROOT),
              'manifest': manifest, 'stagedSha256': staged, 'sourceSha256': {str(p): digest(p) for p in sources},
              'head': self.command('git', 'rev-parse', 'HEAD').stdout.strip(), 'uid': os.geteuid(),
              'instanceSocket': str(self.instance_socket), 'runtimeHome': self.runtime_env['HOME'],
              'state': str(self.data), 'profile': str(self.profile), 'components': components,
              'helperBuild': helper_build})

    def mark(self, name, **evidence):
        self.checks.append({'check': name, **evidence})
        write(self.run / 'checks.json', self.checks)
        print(name, flush=True)

    def spawn(self, label):
        directory = self.run / label
        directory.mkdir()
        argv = list(map(str, [self.entry, '-app', self.stage, '-scheduler-db', self.data / 'scheduler.db',
                              '-log-dir', directory, '-console-mode', 'script']))
        with (self.run / 'commands.jsonl').open('a') as out:
            out.write(json.dumps(argv) + '\n')
        with (directory / 'runtime.log').open('w') as log:
            return subprocess.Popen(argv, cwd=ROOT, env=self.runtime_env, stdout=log, stderr=subprocess.STDOUT,
                                    start_new_session=self.manual)

    def start(self, label):
        # The app's single-instance key is shared across profiles. Never activate an unrelated running copy.
        if self.instance_lock.exists():
            with self.instance_lock.open('rb') as handle:
                try:
                    fcntl.flock(handle, fcntl.LOCK_SH | fcntl.LOCK_NB)
                except BlockingIOError as exc:
                    raise RuntimeError('TimeReview is already running outside this gate') from exc
        self.phase = self.run / label
        self.proc = self.spawn(label)
        self.last_tick = None
        self.state_when('helper ready', lambda _: True)
        entry_evidence = {}
        if self.browser:
            loaded_sha = digest(self.phase / 'script_snapshot.js')
            ensure(loaded_sha == digest(self.stage / 'main.js'), 'Runtime script snapshot differs from staged entry')
            entry_evidence['loadedEntrySha256'] = loaded_sha
        info = json.loads(self.instance_lock.read_text())
        mode = self.instance_socket.stat()
        ensure(info['socket'] == str(self.instance_socket) and stat.S_ISSOCK(mode.st_mode) and
               mode.st_uid == os.geteuid(), 'Runtime did not acquire the expected isolated socket')
        if self.manual:
            installed_sha = digest(self.profile / 'bin/timereview-helper')
            ensure(installed_sha == digest(self.helper), 'installed helper differs from staged fixture')
            entry_evidence['loadedHelperSha256'] = installed_sha
        else:
            entry_evidence['owner'] = self.tree('startup-tree')
        write(self.phase / 'instance.json', {'socket': str(self.instance_socket), 'runtime': self.proc.pid,
                                             'uid': mode.st_uid, **entry_evidence})

    def state_when(self, why, condition, timeout=20):
        def probe():
            ensure(self.proc.poll() is None, 'owned runtime exited unexpectedly; see ' + str(self.phase))
            result = self.command(self.helper, 'ctl', '--profile', self.profile, 'state', allow_failure=True)
            if result.returncode:
                return None
            snap = json.loads(result.stdout)
            ensure(not snap.get('fault'), f'core fault {snap.get("fault")}')
            if condition(snap):
                self.locale = snap['locale']
                with (self.phase / 'state.jsonl').open('a') as out:
                    out.write(json.dumps({'reason': why, **snap}) + '\n')
                return snap
        return await_value(why, probe, timeout)

    def tree(self, label):
        tree = self.window_state()
        write(self.phase / (label + '.json'), tree)
        installed = self.profile / 'bin/timereview-helper'
        owners = []
        for process in tree['processes']:
            if process['executable'] not in (str(self.helper), str(installed)):
                continue
            args = self.command('/bin/ps', '-ww', '-p', process['pid'], '-o', 'command=', allow_failure=True).stdout
            if ' serve --profile ' in args and str(self.profile) in args:
                ensure(digest(Path(process['executable'])) == digest(self.helper), 'running a different helper build')
                owners.append(process['pid'])
        ensure(len(owners) == 1 and not tree['windows'] and not tree['dialogs'],
               'expected one business owner and zero visible app windows')
        return owners[0]

    def window_state(self):
        return json.loads(self.command(self.windows, self.proc.pid, self.executable).stdout)

    def dialog(self, mode, title, *labels):
        tree = self.window_state()
        ensure(not tree['windows'] and len(tree['dialogs']) <= 1, 'unexpected app window or duplicate dialog')
        if not tree['dialogs']:
            return None
        window = tree['dialogs'][0]
        pid = window['owner']
        host = self.bundle / 'Contents/Helpers/OpenDesk UI.app/Contents/MacOS/opendesk-ui-host'
        ensure({'pid': pid, 'executable': str(host)} in tree['processes'], 'dialog not owned by the signed UI host')
        read_only = mode == 'dialog-list'
        result = self.command(self.ax, pid, host, mode, title, *labels, allow_failure=read_only)
        if result.returncode and read_only:
            return None
        data = json.loads(result.stdout)
        self.attempt += 1
        write(self.phase / f'ax-{self.attempt:03d}-{mode}.json', {'window': window, **data})
        return {'window': window, **data}

    def capture_dialog(self, capture, message, *buttons):
        def ready():
            if self.menu('list')['bounds']:
                return None
            result = self.dialog('dialog-list', self.label('autostart.dialogTitle'))
            if result and result['focused']:
                controls = [row for row in result['controls'] if row['bounds']]
                labels = [row['title'] for row in controls if row['role'] == 'AXButton' and row['enabled']]
                if all(labels.count(self.label(key)) == 1 for key in buttons):
                    return result
        result = await_value('dialog with usable controls', ready)
        expected = self.label(message)
        message_in_ax = any(expected in (row['text'], row['title']) for row in result['controls'])
        screenshot = self.phase / f'{capture}-dialog.png'
        self.command('/usr/sbin/screencapture', '-x', '-o', '-l', result['window']['id'], screenshot)
        self.mark('native dialog ' + capture, host=result['pid'], screenshot=str(screenshot),
                  bounds=result['bounds'], frontmost=result['frontmost'], expectedMessage=expected, messageInAX=message_in_ax)
        return result

    def duplicate(self):
        owner = self.tree('before-duplicate')
        second = self.spawn('duplicate')
        try:
            ensure(second.wait(timeout=12) == 0, 'secondary runtime exited unsuccessfully')
        finally:
            if second.poll() is None:
                second.terminate()
                second.wait(timeout=8)
        ensure(self.tree('after-duplicate') == owner, 'second launch changed owner')
        self.mark('single instance, no app window', runtime=self.proc.pid, owner=owner, secondary=second.pid)

    def label(self, key):
        return self.labels[self.locale][key]['text']

    def menu(self, mode, *labels):
        ensure(self.proc.poll() is None, 'runtime exited before tray action')
        data = json.loads(self.command(self.ax, self.proc.pid, self.executable, mode, *labels).stdout)
        ensure(data['pid'] == self.proc.pid, 'AX returned another PID')
        self.attempt += 1
        write(self.phase / f'ax-{self.attempt:03d}-{mode}.json', data)
        return data

    def screenshot(self, menu, capture, field):
        rect = menu[field]
        ensure(rect.get('width', 0) > 0 and rect.get('height', 0) > 0, 'empty AX bounds')
        region = ','.join(str(math.floor(rect[n]) if n in ('x','y') else math.ceil(rect[n]))
                          for n in ('x','y','width','height'))
        self.command('/usr/sbin/screencapture', '-x', '-R' + region, self.phase / f'{capture}-{field}.png')

    def capture_menu(self, capture, snapshot):
        wait_for_closed_menu(self, snapshot)
        self.screenshot(self.menu('list'), capture, 'statusBounds')
        menu = self.menu('open')
        ax_capture = self.phase / f'ax-{self.attempt:03d}-open.json'
        self.screenshot(menu, capture, 'bounds')
        check_menu(self, menu, snapshot)
        self.menu('close')
        self.mark('native menu ' + capture, ax=str(ax_capture), startup=snapshot['startAtLogin'])

    def click(self, *keys, capture=None, snapshot=None, pointer=False):
        if snapshot is not None:
            wait_for_closed_menu(self, snapshot)
        labels = [self.label(key) for key in keys]
        def matches(menu):
            rows = menu['items']
            actual = []
            for target in labels:
                hits = [row for row in rows if row['title'].removeprefix('✓ ') == target and row['enabled']]
                if len(hits) != 1:
                    return None
                actual.append(hits[0]['title'])
                rows = hits[0].get('children', [])
            return actual

        # The Go snapshot can arrive before the JS poll has repainted the native menu.
        # Wait using the read-only AX inventory before pressing the status item.
        labels = await_value('native menu did not publish ' + str(labels), lambda: matches(self.menu('list')), 12)
        if capture:
            self.screenshot(self.menu('list'), capture, 'statusBounds')
        menu = self.menu('open')
        ax_capture = self.phase / f'ax-{self.attempt:03d}-open.json'
        if capture:
            self.screenshot(menu, capture, 'bounds')
        if snapshot is not None:
            check_menu(self, menu, snapshot)
        # AX select rereads the open menu and enforces unique visible, enabled targets at each level.
        selected = self.menu('select-pointer' if pointer else 'select', *labels)
        ensure(selected.get('selected') == labels[-1], 'AX did not select requested row')
        if capture and snapshot is not None:
            self.mark('native menu ' + capture, locale=self.locale, ax=str(ax_capture),
                      menu=str(self.phase / f'{capture}-bounds.png'),
                      statusItem=str(self.phase / f'{capture}-statusBounds.png'),
                      state=str(self.phase / 'state.jsonl'), startAtLogin=snapshot['startAtLogin'])
        return menu

    def quit(self, capture=None):
        menu = self.click('tray.menu.quit', capture=capture)
        ensure(self.proc.wait(timeout=15) == 0, 'tray Quit did not exit normally')
        self.check_exit()
        return menu

    def check_exit(self):
        ensure(self.command(self.helper, 'ctl', '--profile', self.profile, 'state', allow_failure=True).returncode != 0,
               'helper is still serving after tray Quit')
        ensure(not self.instance_socket.exists(), 'instance socket still present after tray Quit')
        locks = [self.instance_lock, self.profile / 'bridge.lock', self.profile / 'timereview-queue.sqlite.lock']
        for lock in locks:
            with lock.open('rb') as handle:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        self.mark('tray quit ' + self.phase.name, pid=self.proc.pid)
        self.proc = None

    def cleanup(self):
        if self.proc and self.proc.poll() is None:
            # A failed/unknown AX outcome is never replayed. Clean up only our Popen handle.
            self.proc.terminate()
            try:
                self.proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait(timeout=5)

    def interval(self, sample, end, report_idle=None):
        # Preserve the shared fixture's report instant, including its sub-second cross-midnight offset.
        begin = self.last_tick + SECOND if self.last_tick else end - MINUTE
        ticks = []
        while begin <= end - SECOND:
            ticks.append(begin)
            begin += SECOND
        observed = datetime.fromisoformat(sample['observedAt'])
        if (not self.last_tick or self.last_tick < observed) and end - MINUTE < observed < end:
            ticks.append(observed)
        ticks = sorted(set(ticks + [end]))
        foreground = sample['foreground']
        directory = self.profile / 'fixture-ticks'
        for now in ticks:
            self.ix += 1
            dest = directory / f'{self.ix:06d}.json'
            tick = {'at': now.isoformat(timespec='milliseconds'), 'appId': 'fixture.' + foreground['name'],
                    'name': foreground['name'], 'path': foreground['path'], 'pid': foreground['hwnd'],
                    'idleMs': sample['idleMs'], 'trusted': True}
            if now == end and report_idle is not None:
                tick['reportIdleMs'] = report_idle
            write(dest.with_suffix('.tmp'), tick)
            dest.with_suffix('.tmp').replace(dest)
        await_value('fixture did not acknowledge final tick', dest.with_suffix('.done').is_file, 25)
        self.last_tick = end


def autostart_hint(state):
    start = state['startAtLogin']
    if start['state'] == 'failed' and start.get('errorCode'):
        return 'autostart.error.' + start['errorCode']


def check_menu(app, menu, state, *, closed=False):
    loc = app.label
    visible = [row for row in menu['items'] if row['title'] and (closed or row['bounds'])]
    titles = [row['title'].removeprefix('✓ ') for row in visible]
    auth = state['authenticated']
    pause = 'tray.menu.resumeTracking' if state['paused'] else 'tray.menu.pauseTracking'
    startup = state['startAtLogin']
    retryable = startup['state'] == 'failed' and startup.get('errorCode') in AUTOSTART_RETRYABLE
    start = ('tray.menu.startAtLogin' if startup['state'] in ('disabled', 'enabled') else
             'autostart.retryTitle' if retryable else 'autostart.' + startup['state'] + 'Title')
    hint = autostart_hint(state)
    order = ['tray.menu.logout' if auth else 'tray.menu.login', 'tray.menu.openReport', pause, start]
    if startup['desired'] and startup['state'] in ('approval', 'systemDisabled'):
        order.append('autostart.allow')
    if hint:
        order.append(hint)
    order.extend(('tray.menu.language', 'tray.menu.growth', 'tray.menu.earn', 'tray.menu.quit'))
    status = state.get('messageKey')
    if status:
        order.insert(0, status)
    expected = list(map(loc, order))
    ensure(titles == expected, f'visible menu differs: {titles} vs {expected}')
    by_title = dict(zip(titles, visible))
    disabled = {status, hint}
    if not auth or state.get('restoring'):
        disabled.add(pause)
    if startup['state'] == 'unsupported':
        disabled.add(start)
    if startup['state'] == 'failed' and not retryable:
        disabled.add(start)
    for key in order:
        ensure(by_title[loc(key)]['enabled'] == (key not in disabled), f'wrong availability for {key}')
    toggle = by_title[loc(start)]
    ensure(bool(toggle.get('checked') or toggle['title'].startswith('✓ ')) == startup['checked'],
           'wrong login-item checkmark')
    children = by_title[loc('tray.menu.language')].get('children', [])
    selected = 'language.followSystem' if state['languageMode'] == 'system' else (
        'language.chinese' if state['locale'] == 'zh-CN' else 'language.english')
    ensure([r['title'].removeprefix('✓ ') for r in children if r.get('checked') or r['title'].startswith('✓ ')]
           == [loc(selected)], 'wrong language checkmark')


def tray_appearance(app, name, menu, snapshot):
    kind = 'signedOut' if not snapshot['authenticated'] else 'paused' if snapshot['paused'] else 'tracking'
    if snapshot['authenticated'] and snapshot['username']:
        kind += 'User'
    expected = app.labels[snapshot['locale']]['tray.tooltip.' + kind]['text'].replace('{username}', snapshot['username'])
    matches = expected in (menu['description'], menu['help'])
    app.mark('native tray appearance ' + name, expectedTooltip=expected, description=menu['description'],
             help=menu['help'], tooltipMatches=matches,
             iconCaptureSha256=digest(app.phase / (name + '-statusBounds.png')))


def wait_for_closed_menu(app, snapshot):
    previous = None

    def ready():
        nonlocal previous
        menu = app.menu('list')
        if menu['bounds']:
            previous = None
            return False
        try:
            check_menu(app, menu, snapshot, closed=True)
        except AssertionError:
            previous = None
            return False
        # The runtime applies menu state one row at a time. Wait until a
        # second read confirms that the complete menu and status item settled.
        stable = previous == menu
        previous = menu
        return stable
    await_value('closed native menu did not finish publishing state', ready)


def webpage(app, receiver, key, path, capture=None, ordinary_query=False, *, snapshot=None):
    since = len(receiver.pages)
    menu = app.click(key, capture=capture, snapshot=snapshot)
    page = receiver.page(path, since)[0]
    expected = {'uiLocale': [app.locale], 'uiLocaleSource': ['native']}
    if ordinary_query:
        ensure(not page['route'] and not page['hashQuery'] and page['query'] == dict(expected, range=['today']),
               'dashboard query, language or configured parameters changed')
    elif path == '/dashboard':
        ensure(page['route'] == '/report' and page['hashQuery'] == dict(expected, range=['today']) and
               page['query'] == {'outer': ['keep']}, 'dashboard hash, language or configured parameters changed')
    else:
        ensure(page['query'] == expected and not page['route'], 'localized web navigation changed')
    app.mark(('fixture browser page ' if app.browser else 'system browser ') + path, **page)
    return menu


def authenticated(app, receiver, name):
    return app.state_when('authenticated ' + name, lambda s: s['authenticated'] and s['connected'] and
                          s['username'] == f'{receiver.label}-{name}')


def logout(app):
    app.click('tray.menu.logout')
    state = app.state_when('manual logout', lambda s: not s['authenticated'] and not s['connected'] and not s['loginPending'])
    app.last_tick = None
    return state


def login(app, receiver, name):
    since = len(receiver.pages)
    app.click('tray.menu.login')
    receiver.finish_login(receiver.page('/login', since), name)
    return authenticated(app, receiver, name)


def tray_scenario(app, receiver):
    receiver.configure()
    app.start('first-launch')
    first_login = receiver.page('/login')
    first = app.state_when('fresh profile pending', lambda s: s['loginPending'] and not s['authenticated'])
    signed_out = webpage(app, receiver, 'tray.menu.openReport', '/dashboard', 'logged-out')
    check_menu(app, signed_out, first)
    tray_appearance(app, 'logged-out', signed_out, first)
    app.duplicate()
    ensure(len([p for p, _ in receiver.pages if p['path'] == '/login']) == 1, 'duplicate opened a second login page')
    other = 'en' if app.locale == 'zh-CN' else 'zh-CN'
    app.click('tray.menu.language', 'language.english' if other == 'en' else 'language.chinese')
    app.state_when('manual language', lambda s: s['locale'] == other and s['languageMode'] == 'manual')
    webpage(app, receiver, 'tray.menu.openReport', '/dashboard')
    receiver.finish_login(first_login, 'A')
    state = authenticated(app, receiver, 'A')
    # Require the signed-in menu to have been rendered before capturing it on the next action.
    await_value('tray signed-in menu', lambda: any(row['title'] == app.label('tray.menu.logout') and row['enabled']
                for row in app.menu('list')['items']))
    signed_in = webpage(app, receiver, 'tray.menu.growth', '/common/pay', 'signed-in')
    check_menu(app, signed_in, state)
    tray_appearance(app, 'signed-in', signed_in, state)
    app.click('tray.menu.pauseTracking')
    paused = app.state_when('tracking paused', lambda s: s['paused'])
    paused_menu = app.click('tray.menu.resumeTracking', capture='paused')
    check_menu(app, paused_menu, paused)
    tray_appearance(app, 'paused', paused_menu, paused)
    resumed = app.state_when('tracking resumed', lambda s: s['authenticated'] and s['connected'] and not s['paused'])
    await_value('tray resumed menu', lambda: any(row['title'] == app.label('tray.menu.pauseTracking') and row['enabled']
                for row in app.menu('list')['items']))
    resumed_menu = webpage(app, receiver, 'tray.menu.earn', '/todo/task', 'resumed')
    check_menu(app, resumed_menu, resumed)
    tray_appearance(app, 'resumed', resumed_menu, resumed)
    ensure(state['startAtLogin']['state'] == 'disabled', 'fresh profile already has a login item')
    app.click('tray.menu.startAtLogin')
    configured = app.state_when('fixture login item configured', lambda s: s['startAtLogin']['desired'] and
                                s['startAtLogin']['state'] == 'configured')
    app.click('autostart.configuredTitle', snapshot=configured)
    app.state_when('fixture login item removed', lambda s: s['startAtLogin']['state'] == 'disabled')
    app.mark('login, localized tray and isolated login item')
    app.quit()
    before = len([p for p, _ in receiver.pages if p['path'] == '/login'])
    receiver.configure(dashboard='/dashboard?range=today')
    app.start('ordinary-query')
    authenticated(app, receiver, 'A')
    webpage(app, receiver, 'tray.menu.openReport', '/dashboard', ordinary_query=True)
    ensure(len([p for p, _ in receiver.pages if p['path'] == '/login']) == before,
           'restart with a valid session reopened login')


def set_autostart_system(app, label, authorization='unavailable', *, disabled=False, settings_available=False):
    path = app.profile / 'start-at-login-system.json'
    state = {'authorization': authorization, 'disabled': disabled, 'settingsAvailable': settings_available}
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=app.profile, delete=False) as out:
        temp = Path(out.name)
        try:
            os.fchmod(out.fileno(), 0o600)
            json.dump(state, out)
            out.write('\n')
            out.flush()
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)
    with (app.phase / 'autostart-system.jsonl').open('a') as out:
        out.write(json.dumps({'label': label, 'locale': app.locale, **state}) + '\n')


def assert_autostart_files(app, *, saved, registered):
    def private_file(path):
        info = path.lstat()
        ensure(stat.S_ISREG(info.st_mode) and stat.S_IMODE(info.st_mode) == 0o600,
               f'{path.name} must be a private regular file (0600)')
        return path.read_bytes(), (info.st_ino, info.st_mtime_ns)

    prefs = app.profile / 'start-at-login.json'
    pref_version = None
    if saved is None:
        ensure(not prefs.exists(), 'fresh profile has a saved start-at-login preference')
    else:
        content, pref_version = private_file(prefs)
        ensure(json.loads(content) is saved, 'wrong saved start-at-login preference')

    agents = list((app.profile / 'LaunchAgents').glob('*.plist'))
    ensure(len(agents) == int(registered), f'wrong number of isolated LaunchAgent plists: {agents}')
    if not registered:
        return pref_version, None
    profile_hash = hashlib.sha256(os.fsencode(app.profile.resolve())).hexdigest()[:32]
    label = 'com.opendesk.timereview.' + profile_hash
    content, agent_version = private_file(agents[0])
    plist = plistlib.loads(content)
    args = plist['ProgramArguments']
    ensure(agents[0].stem == plist['Label'] == label and plist['RunAtLoad'] is True and len(args) == 5 and
           args[:2] == ['/bin/sh', str(app.stage / 'native/autostart/launch.sh')] and
           Path(args[2]).resolve() == app.executable and args[3:] == [str(app.stage), str(app.data)],
           'isolated LaunchAgent points outside the current TimeReview entry or profile')
    return pref_version, (agent_version, hashlib.sha256(content).hexdigest())


@contextmanager
def deny_autostart_writes(app, directory):
    info = directory.lstat()
    mode = stat.S_IMODE(info.st_mode)
    ensure(directory in (app.profile, app.profile / 'LaunchAgents') and directory.resolve() == directory and
           directory.is_relative_to(app.run) and stat.S_ISDIR(info.st_mode) and info.st_uid == os.geteuid() and
           mode & 0o700 == 0o700, 'failure injection requires an owned, isolated fixture directory')
    directory.chmod(mode & ~0o222)
    try:
        try:
            with tempfile.NamedTemporaryFile(dir=directory):
                raise AssertionError(f'{directory.name} still allows temporary file creation')
        except PermissionError:
            pass
        yield
    finally:
        directory.chmod(mode)


def observe_no_autostart_dialog(app, label, seconds=0):
    deadline = time.monotonic() + seconds
    observations = 0
    while True:
        tree = app.window_state()
        ensure(not tree['windows'] and not tree['dialogs'], f'{label}: unexpected startup dialog or business window')
        observations += 1
        if time.monotonic() >= deadline:
            break
        time.sleep(.15)
    app.mark('no dialog ' + label, observations=observations, locale=app.locale)


def autostart_locale(app, receiver, locale, *, new_profile):
    language = 'language.chinese' if locale == 'zh-CN' else 'language.english'
    toggle = 'tray.menu.startAtLogin'
    allow = 'autostart.allow'
    title = 'autostart.dialogTitle'
    confirm, later = 'autostart.openSettings', 'autostart.later'
    marker = app.profile / 'start-at-login-settings-opened'
    if app.locale != locale:
        app.click('tray.menu.language', language)

    def observe(label, state, *, desired, checked=False, error=None):
        expected = {'state': state, 'desired': desired, 'checked': checked}
        if error:
            expected['errorCode'] = error
        return app.state_when(f'{locale} {label}', lambda s: s['locale'] == locale and s['startAtLogin'] == expected
                              and 'startAtLoginSettingsFailed' not in s)

    def press(snapshot, label, key):
        app.click(key, capture=f'{locale}-{label}', snapshot=snapshot, pointer=True)

    def inspect(snapshot, label):
        app.capture_menu(f'{locale}-{label}', snapshot)

    def guide(label):
        return app.capture_dialog(f'{locale}-{label}', 'autostart.dialogMessage', later, confirm)

    def dismiss(label, mode, frontmost, *buttons):
        app.dialog(mode, app.label(title), *(app.label(key) for key in buttons))
        def read_closed():
            tree = app.window_state()
            return tree if not tree['windows'] and not tree['dialogs'] and tree['frontmost'] == frontmost else None
        restored = await_value(label + ' closes the dialog and returns focus', read_closed)
        app.mark('dialog dismissed ' + label, locale=locale, frontmost=restored['frontmost'],
                 previousFrontmost=frontmost)

    off = observe('initial Off', 'disabled', desired=False)
    marker.unlink(missing_ok=True)
    assert_autostart_files(app, saved=None if new_profile else False, registered=False)
    set_autostart_system(app, 'system allows normal enable', 'enabled', settings_available=True)
    press(off, 'initial-off', toggle)
    enabled = observe('normal enable', 'enabled', desired=True, checked=True)
    inspect(enabled, 'normal-on')
    observe_no_autostart_dialog(app, 'normal enable')
    press(enabled, 'normal-turn-off', toggle)
    off = observe('normal disable', 'disabled', desired=False)
    inspect(off, 'normal-off')
    observe_no_autostart_dialog(app, 'normal disable')
    ensure(not marker.exists(), 'normal toggling attempted to open settings')

    set_autostart_system(app, 'system has not confirmed yet', settings_available=True)
    press(off, 'enable-for-confirmation', toggle)
    configured = observe('configured without system confirmation', 'configured', desired=True)
    registered = assert_autostart_files(app, saved=True, registered=True)
    inspect(configured, 'configured')
    observe_no_autostart_dialog(app, 'awaiting confirmation')
    # A read-only transition to approval must not prompt. Cancel and explicitly enable again.
    set_autostart_system(app, 'passively requires approval', 'requires-approval', settings_available=True)
    approval = observe('system approval required', 'approval', desired=True)
    inspect(approval, 'passive-approval')
    observe_no_autostart_dialog(app, 'passive approval', 4.2)
    ensure(assert_autostart_files(app, saved=True, registered=True) == registered and not marker.exists(),
           'observing pending approval wrote registration or opened settings')
    press(approval, 'cancel-pending', 'autostart.approvalTitle')
    off = observe('cancelled pending intent', 'disabled', desired=False)
    assert_autostart_files(app, saved=False, registered=False)

    frontmost = app.window_state()['frontmost']
    press(off, 'explicit-enable-for-approval', toggle)
    approval = observe('explicit enable requires approval', 'approval', desired=True)
    guide('explicit-approval')
    ensure(not marker.exists(), 'guide opened settings before an explicit confirmation')
    dismiss('Later', 'dialog-press', frontmost, later)
    observe('Later preserved intent', 'approval', desired=True)
    ensure(not marker.exists(), 'Later opened settings')

    press(approval, 'reopen-for-window-close', allow)
    first_dialog = guide('reopened-approval')
    press(approval, 'repeated-guide-click', allow)
    still_open = guide('single-after-repeat')
    ensure(still_open['window'] == first_dialog['window'], 'repeat opened a second or replacement dialog')
    dismiss('title bar close', 'dialog-close', frontmost)
    observe('window close preserved intent', 'approval', desired=True)
    ensure(not marker.exists(), 'closing the window opened settings')

    press(approval, 'reopen-for-escape', allow)
    escape_dialog = guide('escape-approval')
    if not escape_dialog['frontmost']:
        app.dialog('dialog-focus', app.label(title))
        await_value('dialog took keyboard focus after title bar click',
                    lambda: app.window_state()['frontmost'] == escape_dialog['pid'])
    dismiss('Esc', 'dialog-escape', frontmost)
    observe('Esc preserved intent', 'approval', desired=True)
    ensure(not marker.exists(), 'Esc opened settings')

    assert_autostart_files(app, saved=True, registered=True)
    press(approval, 'reopen-for-settings', allow)
    guide('confirm-settings')
    dismiss('opened fixture settings', 'dialog-press', frontmost, confirm)
    await_value('fixture start-at-login settings receipt', marker.exists)
    ensure(marker.read_bytes() == b'opened\n' and stat.S_IMODE(marker.lstat().st_mode) == 0o600,
           'settings open did not produce the expected private fixture marker')
    marker_mtime = marker.stat().st_mtime_ns
    app.mark('fixture settings opened ' + locale, marker=str(marker), sha256=digest(marker))

    set_autostart_system(app, 'settings unavailable', 'requires-approval')
    press(approval, 'reopen-for-settings-failure', allow)
    guide('confirm-settings-failure')
    app.dialog('dialog-press', app.label(title), app.label(confirm))
    app.capture_dialog(f'{locale}-settings-unavailable', 'autostart.settingsOpenFailed', 'autostart.close')
    dismiss('settings error dismissed', 'dialog-press', frontmost, 'autostart.close')
    ensure(marker.stat().st_mtime_ns == marker_mtime, 'failed settings open replaced success receipt')
    inspect(observe('settings failure only affects the current operation', 'approval', desired=True), 'after-settings-failure')

    registered = assert_autostart_files(app, saved=True, registered=True)
    set_autostart_system(app, 'system allows login item', 'enabled', settings_available=True)
    inspect(observe('system allowed', 'enabled', desired=True, checked=True), 'system-allowed')
    observe_no_autostart_dialog(app, 'system allowed')
    set_autostart_system(app, 'system revokes login item', 'enabled', disabled=True, settings_available=True)
    revoked = observe('system revoked', 'systemDisabled', desired=True)
    inspect(revoked, 'revoked')
    observe_no_autostart_dialog(app, 'system revoked', 4.2)
    press(revoked, 'reopen-for-revocation', allow)
    guide('revocation')
    dismiss('revocation Later', 'dialog-press', frontmost, later)
    set_autostart_system(app, 'system restores login item', 'enabled', settings_available=True)
    restored = observe('system restored', 'enabled', desired=True, checked=True)
    inspect(restored, 'restored')
    observe_no_autostart_dialog(app, 'system restored')
    preference, registration = assert_autostart_files(app, saved=True, registered=True)
    ensure((preference, registration) == registered and marker.stat().st_mtime_ns == marker_mtime,
           'observing system changes rewrote preference/registration or opened Settings')
    app.mark('external changes respected ' + locale, preferenceInode=preference[0],
             preferenceMtimeNs=preference[1], plistInode=registration[0][0],
             plistMtimeNs=registration[0][1], plistSha256=registration[1])

    with deny_autostart_writes(app, app.profile):
        press(restored, 'restored', toggle)
        failed_save = observe('saving Off failed', 'failed', desired=True, checked=True, error='settings_save_failed')
        ensure(assert_autostart_files(app, saved=True, registered=True) == registered,
               'failed preference save changed the registration')
    press(failed_save, 'save-failed', 'autostart.retryTitle')
    off = observe('retry saved Off and removed registration', 'disabled', desired=False)
    assert_autostart_files(app, saved=False, registered=False)

    with deny_autostart_writes(app, app.profile / 'LaunchAgents'):
        press(off, 'save-retried', toggle)
        failed_registration = observe('registering On failed', 'failed', desired=True, error='registration_failed')
        assert_autostart_files(app, saved=True, registered=False)
    press(failed_registration, 'registration-failed', 'autostart.retryTitle')
    enabled = observe('retry registered On', 'enabled', desired=True, checked=True)
    assert_autostart_files(app, saved=True, registered=True)
    press(enabled, 'registration-retried', toggle)
    off = observe('intentionally turned Off', 'disabled', desired=False)
    assert_autostart_files(app, saved=False, registered=False)
    webpage(app, receiver, 'tray.menu.openReport', '/dashboard', f'{locale}-closed', snapshot=off)


def autostart_scenario(app, receiver):
    receiver.configure()
    app.start('autostart')
    first_login = receiver.page('/login')
    first = app.state_when('fresh profile pending login', lambda s: s['loginPending'] and not s['authenticated'])
    ensure(first['startAtLogin'] == {'state': 'disabled', 'desired': False, 'checked': False},
           'fresh TimeReview profile must default to Off')
    assert_autostart_files(app, saved=None, registered=False)
    pid, owner = app.proc.pid, app.tree('before-autostart')
    receiver.finish_login(first_login, 'A')
    active = authenticated(app, receiver, 'A')
    for locale in ('zh-CN', 'en'):
        autostart_locale(app, receiver, locale, new_profile=locale == 'zh-CN')
        current = authenticated(app, receiver, 'A')
        ensure(current['generation'] == active['generation'] and not current['paused'] and app.proc.pid == pid and
               app.tree(f'after-autostart-{locale}') == owner, 'turning Off changed the active session or process')
    sample = app.fixture['samples'][0]
    app.interval(sample, datetime.fromisoformat(sample['reportAt']))
    receipt = received_count(receiver, 'A', 1)[0]
    check_receipt(receipt, expected_form(sample, receiver.accounts['A']), 'A')
    await_value('post-disable fixture activity ACK not checkpointed', lambda: not queue(app.profile))
    ensure(len([p for p, _ in receiver.pages if p['path'] == '/login']) == 1, 'turning Off requested another login')
    app.mark('TimeReview stayed active after turning start at login Off', runtime=pid, owner=owner,
             username=active['username'], generation=active['generation'], eventKey=receipt['event_key'])
    set_autostart_system(app, 'require approval before app exit', 'requires-approval', settings_available=True)
    off = app.state_when('off before checking quit with a dialog', lambda s: s['startAtLogin']['state'] == 'disabled')
    app.click('tray.menu.startAtLogin', snapshot=off, pointer=True)
    app.capture_dialog('quit-with-dialog', 'autostart.dialogMessage', 'autostart.later', 'autostart.openSettings')
    before = assert_autostart_files(app, saved=True, registered=True)
    marker = app.profile / 'start-at-login-settings-opened'
    marker_mtime = marker.stat().st_mtime_ns
    app.quit()
    app.start('pending-relaunch')
    pending = app.state_when('pending intent after relaunch', lambda s: s['authenticated'] and
                             s['startAtLogin'] == {'state': 'approval', 'checked': False, 'desired': True})
    app.capture_menu('pending-relaunch', pending)
    observe_no_autostart_dialog(app, 'relaunch with pending intent', 4.2)
    ensure(assert_autostart_files(app, saved=True, registered=True) == before and marker.stat().st_mtime_ns == marker_mtime,
           'relaunch attempted to change registration or open Settings')
    app.click('autostart.approvalTitle', snapshot=pending, pointer=True)
    app.state_when('pending intent cancelled after relaunch', lambda s: s['startAtLogin']['state'] == 'disabled')
    assert_autostart_files(app, saved=False, registered=False)
    app.quit()


def manual_session(app, receiver):
    receiver.configure()
    app.start('manual-launch')
    last_index, _ = await_value('no first-login URL from TimeReview', lambda: app.browser.latest(receiver.origin))
    landing = receiver.origin + '/fixture/open'
    print(f'用浏览器手动打开 {landing}，为合成账号 X-A 登录。', flush=True)
    print('从托盘请求报表或其他页面后，等终端提示再访问同一地址。用托盘「退出程序」结束。', flush=True)
    visited = 0
    completed = set()
    while app.proc.poll() is None:
        for page in receiver.pages[visited:]:
            visited += 1
            public, callbacks = page
            callback = tuple(callbacks)
            if public['path'] == '/login' and callback and callback not in completed:
                receiver.finish_login(page, 'A')
                authenticated(app, receiver, 'A')
                completed.add(callback)
                print('合成账号 X-A 已登录。', flush=True)
        capture = app.browser.latest(receiver.origin)
        if capture and capture[0] > last_index:
            last_index, url = capture
            print(f'页面 {urlsplit(url).path} 已就绪，手动打开 {landing}。', flush=True)
        time.sleep(.12)
    ensure(app.proc.returncode == 0, 'Runtime did not exit normally')
    app.check_exit()


def windows_contract():
    """Run the real entry and tray projection with an in-memory App Shell and no helper."""
    subprocess.run(['node', '--test', HERE / 'windows-contract.cjs'], cwd=PACKAGE, check=True, timeout=15)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--runtime', type=Path, default=DEFAULT_RUNTIME, help='absolute signed Runtime executable')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--windows-contract', action='store_true', help='test the Windows menu without a desktop or helper')
    mode.add_argument('--tray-only', action='store_true', help='stop after the first-launch/login/tray checks')
    mode.add_argument('--autostart-only', action='store_true',
                      help='exercise the isolated start-at-login tray and use captured URLs with headless Chromium')
    mode.add_argument('--manual', action='store_true', help='open isolated fixture pages by hand and use the tray')
    parser.add_argument('--headless', action='store_true', help='visit URLs captured by the fixture in headless Chromium')
    parser.add_argument('--runtime-home', type=Path, help='absolute short path to an isolated Runtime home inside .runtime')
    parser.add_argument('--evidence-dir', type=Path, default=EVIDENCE, help='parent of run directories inside .runtime')
    args = parser.parse_args()
    if args.windows_contract:
        windows_contract()
        return
    if args.manual and (args.headless or args.runtime_home):
        parser.error('--manual uses hand-opened pages and a fresh isolated Runtime home')
    ensure(sys.platform == 'darwin' and args.runtime.is_absolute(), 'macOS and an absolute Runtime executable are required')
    os.umask(0o077)
    runtime_root = (ROOT / '.runtime').resolve()
    evidence = args.evidence_dir.resolve()
    ensure(evidence.is_relative_to(runtime_root), 'evidence directory must be inside the repository .runtime')
    if args.runtime_home:
        ensure(args.runtime_home.is_absolute() and args.runtime_home.resolve().is_relative_to(runtime_root),
               'runtime home must be an absolute alias or directory inside the repository .runtime')
        ensure(args.runtime_home.resolve() != runtime_root, 'runtime home must be a dedicated directory')
    evidence.mkdir(parents=True, exist_ok=True)
    headless = args.headless or args.autostart_only
    run_mode = 'manual' if args.manual else 'autostart-only' if args.autostart_only else 'tray-only' if args.tray_only else 'business'
    prefix = 'manual-' if args.manual else 'autostart-' if args.autostart_only else 'tray-'
    run = Path(tempfile.mkdtemp(dir=evidence, prefix=prefix)).resolve()
    print(run, flush=True)
    result = {'status': 'running', 'mode': run_mode,
              'evidence': str(run), 'browser': ('captured-manual' if args.manual else
                                               'captured-headless' if headless else 'system-default')}
    write(run / 'run.json', result)
    try:
        with ExitStack() as cleanup:
            runtime_home = args.runtime_home
            if not runtime_home:
                alias = Path(cleanup.enter_context(tempfile.TemporaryDirectory(prefix='tr.', dir='/tmp')))
                home = run / 'home'
                home.mkdir()
                runtime_home = alias / 'h'
                runtime_home.symlink_to(home, target_is_directory=True)
            app = App(run, args.runtime, runtime_home, manual=args.manual)
            if headless or args.manual:
                app.browser = CapturedBrowser(app)
            app.prepare()
            x = Receiver(run, app.profile, 'X', app.fixture['accountId'], app.browser, manual=args.manual)
            cleanup.callback(x.stop)
            cleanup.callback(app.cleanup)
            if args.manual:
                manual_session(app, x)
            elif args.autostart_only:
                autostart_scenario(app, x)
            else:
                tray_scenario(app, x)
                if args.tray_only:
                    signed_out = logout(app)
                    wait_for_closed_menu(app, signed_out)
                    menu = app.quit(capture='after-logout')
                    check_menu(app, menu, signed_out)
                    tray_appearance(app, 'after-logout', menu, signed_out)
                else:
                    business_scenario(app, x, cleanup)
            if headless:
                app.browser.assert_consumed()
                appearances = [check for check in app.checks if 'tooltipMatches' in check]
                ensure(all(check['tooltipMatches'] for check in appearances), 'native tooltip differs from the current state')
            ensure(not x.errors, f'backend X rejected requests: {x.errors}')
        result['status'] = 'passed'
    except BaseException as exc:
        result.update(status='failed', error=f'{type(exc).__name__}: {exc}')
        raise
    finally:
        write(run / 'run.json', result)


def expected_form(sample, account, at=None):
    # The legacy shared golden exercises titles-on. App-level capture always submits an empty title.
    form = dict(sample['wantForm'], title='')
    if at is not None:
        form.update(userId=str(account), createTime=at.strftime('%Y-%m-%d %H:%M:%S') + f'.{account:03d}{at.microsecond//1000:03d}',
                    timestamp=str(round(at.timestamp() * 1000)))
    return form


def verify_offline_row(row, sample, receiver):
    account = receiver.accounts['A']
    want = expected_form(sample, account)
    ensure(row['event_key'] and (row['backend'], row['account'], row['app_id'], row['occurred_unix_ms']) ==
           (receiver.origin, account, 'fixture.' + sample['foreground']['name'], int(want['timestamp'])),
           f"wrong queue identity or original timestamp for {sample['id']}")
    ensure(single_form(row['form']) == want, f"wrong frozen form for {sample['id']}")


def check_receipt(row, form, identity):
    ensure(row['identity'] == identity and row['account'] == int(form['userId']) and row['event_key'] and
           single_form(row['form']) == form, 'receipt differs from expected token, account or original form')


def received_count(receiver, name, count):
    def read():
        ensure(not receiver.errors, f'receiver contract failure: {receiver.errors}')
        records = receiver.readback(name)
        ensure(len(records) <= count, 'extra accepted activity')
        return records if len(records) == count else None
    return await_value(f'{receiver.label}/{name} expected {count} accepted activities', read, 38)


def events(receiver, kind):
    path = receiver.run / f'receiver-{receiver.label}.jsonl'
    with receiver.lock:
        return [e for e in map(json.loads, path.read_text().splitlines()) if e['kind'] == kind]


def same_queue(app, rows, label):
    actual = queue(app.profile)
    write(app.phase / (label + '.json'), actual)
    ensure(actual == rows, f'{label}: durable queue changed unexpectedly')


def measured_business(app, x, y):
    samples = app.fixture['samples']
    first, second, third = samples
    account = app.fixture['accountId']
    replay = datetime.fromisoformat(app.fixture['replayAt'])
    guards = {g['id']: g for g in app.fixture['guards']}
    active = guards['idle_29999ms']['idleMs']
    idle = guards['idle_30000ms']['idleMs']

    app.interval(first, datetime.fromisoformat(first['reportAt']))
    receipt = received_count(x, 'A', 1)[0]
    check_receipt(receipt, expected_form(first, account), 'A')
    await_value('F1 ACK not checkpointed', lambda: not queue(app.profile))
    app.mark('F1 committed before send and accepted', eventKey=receipt['event_key'])
    x.stop()  # Real connection refusal. Close the listener while generating F2/F3 and quitting.
    for sample in (second, third):
        app.interval(sample, datetime.fromisoformat(sample['reportAt']))
    backlog = queue(app.profile)
    ensure(len(backlog) == 2, 'offline capture did not produce exactly F2/F3')
    for row, sample in zip(backlog, (second, third)):
        verify_offline_row(row, sample, x)
    ensure(len({r['event_key'] for r in [receipt, *backlog]}) == 3, 'duplicate activity identity')
    same_queue(app, backlog, 'queue-offline')
    old_pid = app.proc.pid
    app.quit()
    same_queue(app, backlog, 'queue-after-offline-quit')

    x.mode = 'invalid'
    x.start()
    logins_before = len(events(x, 'browser-get'))
    app.start('restart-with-backlog')
    ensure(old_pid != app.proc.pid, 'offline restart did not replace Runtime')
    authenticated(app, x, 'A')
    await_value('missing-code ACK not exercised', lambda: events(x, 'invalid-ack'))
    ensure(len(events(x, 'browser-get')) == logins_before, 'restored session unexpectedly opened a webpage')
    same_queue(app, backlog, 'after-missing-code')
    x.mode = 'bad-code'
    await_value('string-code ACK not exercised', lambda: any(e['reason'] == 'string-code' for e in events(x, 'invalid-ack')), 38)
    same_queue(app, backlog, 'after-string-code')
    app.click('tray.menu.pauseTracking', capture='tracking')
    app.state_when('paused with backlog', lambda s: s['paused'] and s['pending'] == 2)
    app.interval(first, replay)
    same_queue(app, backlog, 'after-paused-report')
    app.click('tray.menu.resumeTracking', capture='paused')
    app.state_when('resumed', lambda s: not s['paused'])
    app.interval(first, replay + MINUTE)
    same_queue(app, backlog, 'after-resume-first-opportunity')
    app.interval(first, replay + 2 * MINUTE, report_idle=idle)
    same_queue(app, backlog, 'after-idle-threshold')
    app.mark('offline restart, missing/string-code ACK, pause/resume and report idle', keys=[r['event_key'] for r in backlog])

    logout(app)
    same_queue(app, backlog, 'after-manual-logout')
    x.mode = 'ack'
    login(app, x, 'B')
    b_at = replay + 4 * MINUTE
    app.interval(first, b_at, report_idle=active)
    check_receipt(received_count(x, 'B', 1)[0], expected_form(first, x.accounts['B'], b_at), 'B')
    await_value('B ACK not checkpointed', lambda: queue(app.profile) == backlog)
    ensure(x.readback('A') == [receipt], 'X/B received X/A backlog')
    app.quit()
    same_queue(app, backlog, 'x-backlog-after-b-quit')

    # Same profile and numeric account on a second origin. Y rejects every X credential at either endpoint.
    y.configure()
    app.start('other-backend')
    y.finish_login(y.page('/login'), 'A')
    authenticated(app, y, 'A')
    y_at = replay + 6 * MINUTE
    app.interval(third, y_at)
    check_receipt(received_count(y, 'A', 1)[0], expected_form(third, account, y_at), 'A')
    await_value('Y ACK changed X partition', lambda: queue(app.profile) == backlog)
    ensure(y.readback('B') == [] and not y.errors, f'foreign request at Y: {y.errors}')
    app.quit()
    same_queue(app, backlog, 'x-backlog-after-y-quit')

    x.configure()
    app.start('return-original-backend')
    authenticated(app, x, 'B')
    ensure(len(x.readback('B')) == 1 and x.readback('A') == [receipt], 'account-scoped readback changed')
    logout(app)
    x.mode = 'invalid'
    login(app, x, 'A')
    app.click('tray.menu.pauseTracking')
    app.state_when('original partition paused before replay', lambda s: s['paused'] and s['pending'] == 2)
    x.mode = 'ack'
    accepted = received_count(x, 'A', 3)
    for frozen, received in zip(backlog, accepted[1:]):
        ensure(received == {'event_key': frozen['event_key'], 'identity': 'A', 'account': account, 'form': frozen['form']},
               'FIFO replay changed key, token ownership, sequence or form bytes')
    app.state_when('valid ACKs while still paused', lambda s: s['paused'] and s['pending'] == 0)
    app.interval(first, replay + 7 * MINUTE)
    same_queue(app, [], 'empty-after-paused-report')
    ensure(x.readback('A') == accepted, 'paused report created another receipt')
    app.mark('valid FIFO ACK while paused and report generated nothing')
    app.quit()
    same_queue(app, [], 'empty-after-valid-acks-and-quit')
    app.start('verify-checkpoint')
    authenticated(app, x, 'A')
    same_queue(app, [], 'empty-after-valid-acks-and-restart')
    ensure(x.readback('A') == accepted, 'accepted rows changed after restart')
    app.mark('A/B and X/Y isolation, persistent FIFO replay', originalKeys=[r['event_key'] for r in accepted],
             receiverDatabase=str(x.ledger), otherBackendDatabase=str(y.ledger))

    # Logout cancels the old transport. The server can prove peer EOF or that it wrote a reply, never that the
    # client processed a late 401. Both fixture cases must leave the replacement usable for another real report.
    current = 'A'
    at = replay + 8 * MINUTE
    for case in app.fixture['late401']:
        generation = authenticated(app, x, current)['generation']
        x.mode = 'hold401'
        x.hold = (threading.Event(), threading.Event(), [], threading.Event())
        app.interval(second, at)
        ensure(x.hold[0].wait(8), 'original upload did not reach held 401 barrier')
        frozen = queue(app.profile)
        ensure(len(frozen) == 1, 'held 401 must leave exactly one durable row')
        logout(app)
        replacement = current if case['sameToken'] else ('A2' if current == 'A' else 'A')
        x.mode = 'invalid'
        replaced = login(app, x, replacement)
        ensure(replaced['generation'] != generation, 're-login reused generation')
        x.hold[1].set()
        ensure(x.hold[3].wait(5), 'old receiver did not release 401')
        same_queue(app, frozen, 'retained-' + case['id'])
        ensure(authenticated(app, x, replacement)['generation'] == replaced['generation'], 'old reply cleared new login')
        x.mode = 'ack'
        count = len(accepted) + 2
        at += 2 * MINUTE
        app.interval(third, at)
        accepted = received_count(x, replacement, count)
        ensure(accepted[-2]['event_key'] == frozen[0]['event_key'] and accepted[-2]['form'] == frozen[0]['form'] and
               accepted[-2]['identity'] == replacement, 'held upload did not replay under its replacement credential')
        check_receipt(accepted[-1], expected_form(third, account, at), replacement)
        await_value('replacement ACK failed to checkpoint', lambda: not queue(app.profile))
        ensure(authenticated(app, x, replacement)['generation'] == replaced['generation'], 'replacement was later invalidated')
        app.mark(case['id'], oldGeneration=generation, newGeneration=replaced['generation'],
                 receiverObserved=x.hold[2], clientProcessedLate401='unverified', replacementReceipt=accepted[-1]['event_key'])
        current = replacement
        at += MINUTE
    logout(app)
    app.quit()
    same_queue(app, [], 'after-final-logout-and-quit')
    login_pages_before = len(events(x, 'browser-get'))
    app.start('verify-logged-out')
    app.state_when('logged out across restart', lambda s: not s['authenticated'] and not s['connected'] and not s['loginPending'])
    ensure(x.readback('A') == accepted, 'logged out restart changed receipts')
    app.quit()
    ensure(len(events(x, 'browser-get')) == login_pages_before, 'logged-out startup opened a webpage')
    app.mark('manual logout persists separately from application quit')


def business_scenario(app, x, cleanup):
    y = Receiver(app.run, app.profile, 'Y', app.fixture['accountId'], app.browser)
    cleanup.callback(y.stop)
    measured_business(app, x, y)
    ensure(not y.errors, f'backend Y rejected requests: {y.errors}')


if __name__ == '__main__':
    main()
