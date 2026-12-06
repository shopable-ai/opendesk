#!/usr/bin/env python3
"""Verify the loopback development service with the scheduled TimeReview helper."""
import argparse
from datetime import datetime
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from urllib.parse import parse_qs, urlencode, urlsplit

sys.dont_write_bytecode = True
from dev_server import ACTIVITY, LOGIN
from receiver import await_value, ensure, queue, rows, single_form
from run import App, EVIDENCE, FIXTURE, HERE, PACKAGE, ROOT, digest, expected_form, write

DAY = '/app/todo/action/days?getType=1&page=1&size=9999&day='
VUE = 'http://127.0.0.1:19100'
DEFAULT_HELPER = ROOT / '.runtime/build/timereview/fixture/bin/timereview-helper'


def request(port, path, *, body=None, token=None, key=None, content_type='application/json'):
    headers = {}
    if body is not None:
        headers['Content-Type'] = content_type
    if token is not None:
        headers['Authorization'] = token
    if key is not None:
        headers['Idempotency-Key'] = key
    connection = HTTPConnection('127.0.0.1', port, timeout=5)
    try:
        connection.request('GET' if body is None else 'POST', path, body, headers)
        response = connection.getresponse()
        raw = response.read()
        return response.status, raw
    finally:
        connection.close()


def ok(port, path, **options):
    status, raw = request(port, path, **options)
    result = json.loads(raw)
    ensure(status == 200 and result['code'] == 1000, f'{path} did not return a success envelope')
    return result.get('data')


def start(command, log):
    with log.open('a') as output:
        return subprocess.Popen(command, cwd=ROOT, stdout=output, stderr=subprocess.STDOUT)


def stop(process):
    if process and process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=8)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=4)


class Server:
    def __init__(self, port, state, profile=None):
        self.port = port
        self.state = state
        self.log = state.parent / (state.name + '.jsonl')
        self.db = state / 'timereview-server.sqlite'
        self.origin = f'http://127.0.0.1:{port}'
        self.command = [sys.executable, HERE / 'dev_server.py', '--port', str(port), '--state', state]
        if profile:
            self.command.extend(['--observe-queue', profile])
        self.proc = None

    def start(self):
        self.proc = start(self.command, self.log)

        def listening():
            ensure(self.proc.poll() is None, f'backend exited, see {self.log}')
            try:
                status, raw = request(self.port, '/health')
                return status == 200 and json.loads(raw)['service'] == 'timereview-local'
            except ConnectionError:
                return False

        await_value('backend did not listen', listening)

    def stop(self):
        stop(self.proc)

    def token(self, account):
        credentials = rows(self.db, 'SELECT username, password FROM account WHERE id=?', (account,))[0]
        return ok(self.port, LOGIN, body=json.dumps(credentials))['token']

    def day(self, day, token):
        return ok(self.port, DAY + day, token=token)['list']

    def events(self, kind):
        return [item for item in map(json.loads, self.log.read_text().splitlines()) if item['event'] == kind]


class Helper:
    interval = App.interval

    def __init__(self, run, executable):
        self.run = run
        self.profile = run / 'profile'
        self.profile.mkdir(mode=0o700)
        self.helper = executable
        self.proc = None
        self.ix = 0
        self.last_tick = None

    def configure(self, backend):
        write(self.profile / 'profile.json', {
            'ActionBase': backend.origin, 'ActionBase_LOGIN': VUE + '/login',
            'ActionBaseWWW': VUE + '/', 'ActionDashboard': VUE + '/todo/time-review',
        })

    def start(self, phase):
        self.last_tick = None
        self.proc = start([self.helper, 'serve', '--profile', self.profile, '--runtime', self.helper,
                           '--package', PACKAGE, '--capture-urls'], self.run / (phase + '.log'))
        self.state('helper ready', lambda _: True)

    def ctl(self, action, check=True):
        proc = subprocess.run([self.helper, 'ctl', '--profile', self.profile, action],
                              capture_output=True, check=check, timeout=10)
        return json.loads(proc.stdout) if proc.returncode == 0 else None

    def state(self, description, condition):
        def probe():
            ensure(self.proc.poll() is None, 'helper exited')
            result = self.ctl('state', check=False)
            ensure(not result or not result.get('fault'), 'helper reported a core fault')
            return result if result and condition(result) else None
        return await_value(description, probe)

    def quit(self):
        self.ctl('quit')
        ensure(self.proc.wait(timeout=10) == 0, 'helper failed to shut down normally')

    def login(self, token):
        path = self.profile / 'fixture-urls.ndjson'
        pending = self.ctl('state')['loginPending']
        before = len(path.read_text().splitlines()) if not pending and path.exists() else 0
        if not pending:
            self.ctl('login')

        def last_url():
            lines = path.read_text().splitlines() if path.exists() else []
            return json.loads(lines[-1])['url'] if len(lines) > before else None

        target = urlsplit(await_value('no desktop login URL', last_url))
        ensure(target.hostname == '127.0.0.1' and target.port == 19100 and target.path == '/login',
               'unexpected desktop login destination')
        callback = urlsplit(parse_qs(target.query)['callback'][0])
        ensure(callback.hostname == '127.0.0.1' and callback.path == '/login', 'unexpected callback destination')
        status, _ = request(callback.port, callback.path + '?' + callback.query + '&' + urlencode({'token': token}))
        ensure(status == 200, 'desktop callback rejected local login token')
        self.state('desktop account A did not authenticate', lambda state: state.get('username') == 'timereview-a')


def post(server, token, key, form):
    return request(server.port, ACTIVITY, body=form, token=token, key=key,
                   content_type='application/x-www-form-urlencoded')[0]


def scenario(run, executable, port, alternate_port):
    app = Helper(run, executable)
    x = Server(port, run / 'server-x', app.profile)
    y = Server(alternate_port, run / 'server-y')
    first, second, third = json.loads(FIXTURE.read_text())['samples']
    try:
        x.start()
        y.start()
        a, b = x.token(42), x.token(43)
        ya = y.token(42)
        app.configure(x)
        app.start('initial')
        app.login(a)
        app.interval(first, datetime.fromisoformat(first['reportAt']))
        receipt = await_value('F1 was not committed', lambda: x.events('committed'))[0]
        ensure(receipt['queueHead'] == receipt['key'] and receipt['titleEmpty'], 'F1 missing pre-ACK proof')
        await_value('F1 did not durably dequeue', lambda: not queue(app.profile))
        app.quit()
        app.start('verify-f1-checkpoint')
        app.state('restart lost the F1 checkpoint or session', lambda state: state['authenticated'] and not state['pending'])
        ensure(not queue(app.profile), 'F1 queue was not empty after restart')

        x.stop()
        try:
            request(port, '/health')
        except ConnectionRefusedError:
            pass
        else:
            raise AssertionError('X listener was still reachable during offline capture')
        for sample in (second, third):
            app.interval(sample, datetime.fromisoformat(sample['reportAt']))
        pending = queue(app.profile)
        ensure(len(pending) == 2, 'offline client did not queue F2/F3')
        for saved, sample in zip(pending, (second, third)):
            ensure((saved['backend'], saved['account'], single_form(saved['form'])) ==
                   (x.origin, 42, expected_form(sample, 42)), 'offline destination or original form changed')
        app.quit()
        ensure(queue(app.profile) == pending, 'normal exit changed the offline queue')

        control = x.state / 'ack-mode'
        control.write_text('missing-code')
        x.start()
        app.start('restart')
        app.state('saved X session not restored', lambda state: state['authenticated'] and state['pending'] == 2)
        for mode in ('missing-code', 'string-code'):
            control.write_text(mode)
            evidence = await_value(f'{mode} not exercised', lambda: next(
                (item for item in x.events('invalid-ack') if item['mode'] == mode), None), timeout=40)
            ensure(evidence['queueHead'] == pending[0]['event_key'] and queue(app.profile) == pending,
                   f'{mode} changed the durable queue head')
        control.write_text('ack')
        await_value('F2/F3 did not durably dequeue', lambda: not queue(app.profile), timeout=40)
        committed = x.events('committed')
        ensure([event['key'] for event in committed[1:]] == [row['event_key'] for row in pending] and
               all(event['queueHead'] == event['key'] for event in committed), 'server did not commit in original FIFO order')
        app.quit()
        app.start('verify-checkpoint')
        app.state('restart lost the checkpoint or session', lambda state: state['authenticated'] and not state['pending'])
        ensure(not queue(app.profile), 'queue was not empty after another restart')
        app.quit()

        before_restart = x.proc.pid
        x.stop()
        x.start()
        ensure(x.proc.pid != before_restart and a == x.token(42), 'service restart lost its isolated scope')
        dates = ('2026-12-03', '2026-12-04')
        result = [x.day(day, a) for day in dates]
        ensure(list(map(len, result)) == [1, 2], 'wrong date rows')
        for event, sample, read in zip(committed, (first, second, third), result[0] + list(reversed(result[1]))):
            want = expected_form(sample, 42)
            ensure((read['eventKey'], read['createTime'], read['timestamp'], read['userId'], read['title']) ==
                   (event['key'], want['createTime'], int(want['timestamp']), 42, ''), 'authorized readback changed the event')
        ensure(all(not x.day(day, b) for day in dates), 'foreign account rows were visible')
        ensure(request(port, DAY + dates[0])[0] == 401 and request(alternate_port, DAY + dates[0], token=a)[0] == 401 and
               not y.day(dates[0], ya), 'unauthorized or cross-backend read accepted')

        original = pending[0]['form']
        key = pending[0]['event_key']
        changed = single_form(original)
        ensure(post(x, a, key, original) == 200, 'same-key retry rejected')
        changed['title'] = 'conflict'
        ensure(post(x, a, key, urlencode(changed)) == 409, 'conflicting same-key payload accepted')
        changed['userId'] = '43'
        ensure(post(x, b, key, urlencode(changed)) == 409 and post(x, b, key, original) == 403,
               'cross-account write accepted')
        ensure(post(y, a, key, original) == 401 and post(y, ya, key, original) == 200,
               'cross-backend credential isolation failed')
        ensure(request(port, ACTIVITY, body='{"times":[]}', token=a)[0] == 415, 'batch JSON unexpectedly accepted')

        changed.update(userId='42', title='', timestamp='1796313600000')
        for fraction in ('000000', '000001'):
            changed['createTime'] = '2026-12-04 00:00:00.' + fraction
            ensure(post(y, ya, 'midnight-' + fraction, urlencode(changed)) == 200, 'midnight probe was rejected')
        changed['userId'] = '43'
        ensure(post(y, y.token(43), 'midnight-b', urlencode(changed)) == 200,
               'different owner and key with the same wall clock collided')
        ensure(not y.day(dates[0], ya) and len(y.day(dates[1], ya)) == 3 and len(y.day(dates[1], y.token(43))) == 1,
               'half-open day or alternate server/account result differs')
        ensure([x.day(day, a) for day in dates] == result and len(rows(x.db, 'SELECT 1 FROM activity')) == 3,
               'retry or conflict changed the ledger')
        evidence = {'status': 'passed', 'observations': 'deterministic helper fixture', 'events': committed,
                    'days': dict(zip(dates, result)), 'serverRestart': True, 'duplicateIncrement': 0,
                    'f1CheckpointAfterRestart': True, 'fifoCheckpointAfterRestart': True,
                    'offlineConnectionRefused': True, 'invalidAckModes': ['missing-code', 'string-code'],
                    'accounts': {'X/A': 3, 'X/B': 0, 'Y/A': 3, 'Y/B': 1}, 'helperSha256': digest(executable)}
        write(run / 'result.json', evidence)
        print(json.dumps(evidence, ensure_ascii=False), flush=True)
    finally:
        stop(app.proc)
        x.stop()
        y.stop()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--helper', type=Path, default=DEFAULT_HELPER)
    parser.add_argument('--port', type=int, default=18001)
    parser.add_argument('--alternate-port', type=int, default=18002)
    args = parser.parse_args()
    os.umask(0o077)
    EVIDENCE.mkdir(parents=True, exist_ok=True)
    run = Path(tempfile.mkdtemp(prefix='dev-loop-', dir=EVIDENCE)).resolve()
    print(run, flush=True)
    try:
        scenario(run, args.helper.resolve(strict=True), args.port, args.alternate_port)
    except BaseException as error:
        write(run / 'result.json', {'status': 'failed', 'error': str(error)})
        raise


if __name__ == '__main__':
    main()
