"""Loopback web, auth and activity endpoints for the TimeReview App Mode gate."""
import json
import secrets
import socket
import sqlite3
import threading
import time
from contextlib import closing
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlsplit


def rows(path, query, parameters=()):
    with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True, timeout=3)) as db:
        db.row_factory = sqlite3.Row
        return [dict(row) for row in db.execute(query, parameters)]


def queue(profile):
    return rows(profile / 'timereview-queue.sqlite', 'SELECT * FROM activity_queue ORDER BY sequence')


def single_form(encoded):
    values = parse_qs(encoded, keep_blank_values=True, strict_parsing=True)
    if any(len(items) != 1 for items in values.values()):
        raise ValueError('repeated form field')
    return {key: items[0] for key, items in values.items()}


def ensure(condition, message):
    if not condition:
        raise AssertionError(message)


def await_value(description, probe, timeout=15):
    end = time.monotonic() + timeout
    while True:
        value = probe()
        if value:
            return value
        if time.monotonic() >= end:
            raise TimeoutError(description)
        time.sleep(.12)


class Receiver:
    def __init__(self, run, profile, label, account, browser=None, *, manual=False):
        self.run = run
        self.profile = profile
        self.label = label
        self.browser = browser
        self.manual = manual
        self.accounts = {'A': account, 'A2': account, 'B': account + 1}
        self.tokens = {name: secrets.token_urlsafe(24) for name in self.accounts}
        self.port = 0
        self.server = None
        self.pages = []
        self.lock = threading.Lock()
        self.mode = 'ack'
        self.hold = None
        self.errors = []
        self.ledger = run / f'receiver-{label}.sqlite'
        with closing(sqlite3.connect(self.ledger)) as db:
            db.execute('CREATE TABLE accepted (event_key TEXT PRIMARY KEY, identity TEXT NOT NULL, account INTEGER NOT NULL, form TEXT NOT NULL)')
        self.start()

    @property
    def origin(self):
        return f'http://127.0.0.1:{self.port}'

    def configure(self, dashboard='/dashboard?outer=keep#/report?range=today'):
        config = {'ActionBase': self.origin, 'ActionBase_LOGIN': self.origin + '/login#/signin',
                  'ActionBaseWWW': self.origin + '/',
                  'ActionDashboard': self.origin + dashboard}
        if self.browser:
            config['CaptureURLs'] = 'true'
        (self.profile / 'profile.json').write_text(json.dumps(config))
        self.log('profile-configured', dashboard=config['ActionDashboard'])

    def log(self, kind, **data):
        record = dict(time_ns=time.time_ns(), kind=kind, **data)
        with self.lock, (self.run / f'receiver-{self.label}.jsonl').open('a', encoding='utf-8') as out:
            out.write(json.dumps(record, ensure_ascii=False) + '\n')

    def start(self):
        receiver = self
        tickets = {}

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass  # The login URL carries a single-use callback state.

            def reply(self, status, body, content_type='application/json'):
                content = body.encode() if isinstance(body, str) else json.dumps(body).encode()
                self.send_response(status)
                self.send_header('Cache-Control', 'no-store')
                self.send_header('Referrer-Policy', 'no-referrer')
                self.send_header('Content-Type', content_type)
                self.send_header('Content-Length', str(len(content)))
                self.end_headers()
                self.wfile.write(content)
                self.wfile.flush()

            def identity(self):
                token = self.headers.get('Authorization')
                return next((name for name, value in receiver.tokens.items() if token == value), None)

            def do_GET(self):
                target = urlsplit(self.path)
                name = self.identity()
                if target.path == '/fixture/open' and receiver.manual:
                    capture = receiver.browser.latest(receiver.origin)
                    if not capture:
                        return self.reply(404, 'Use the TimeReview menu to request a page first.', 'text/plain')
                    self.send_response(303)
                    self.send_header('Location', capture[1])
                    self.send_header('Cache-Control', 'no-store')
                    self.send_header('Referrer-Policy', 'no-referrer')
                    self.send_header('Content-Length', '0')
                    self.end_headers()
                    return
                if target.path == '/app/todo/action/config':
                    receiver.log('auth', identity=name)
                    if name is None or parse_qs(target.query) != {'type': ['exe']}:
                        receiver.errors.append('unexpected credential or config query')
                        return self.reply(401, {'code': 401})
                    return self.reply(200, {'code': 1000, 'data': {'userId': receiver.accounts[name],
                                           'index': receiver.accounts[name], 'username': f'{receiver.label}-{name}'}})
                if target.path == '/fixture/readback' and name:
                    return self.reply(200, receiver.accepted(name))
                if target.path not in ('/dashboard', '/login', '/common/pay', '/todo/task'):
                    return self.reply(404, {})
                ticket = secrets.token_hex(16)
                tickets[ticket] = target.path
                receiver.log('browser-get', path=target.path)
                script = """<!doctype html><meta charset=utf-8><title>TimeReview isolated acceptance</title>
<p>TimeReview isolated test page</p><script>
function arrived() {
  fetch('/beacon/TICKET', {method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({path:location.pathname, query:location.search, hash:location.hash})});
}
addEventListener('hashchange', arrived); arrived();</script>"""
                self.reply(200, script.replace('TICKET', ticket), 'text/html; charset=utf-8')

            def do_POST(self):
                try:
                    self.post()
                except (BrokenPipeError, ConnectionResetError):
                    receiver.log('peer-disconnected', path=urlsplit(self.path).path)
                except Exception as error:
                    receiver.errors.append(f'{type(error).__name__}: {error}')
                    self.reply(409, {'code': 409})

            def post(self):
                size = int(self.headers.get('Content-Length', '0'))
                ensure(0 < size <= 16384, 'invalid body size')
                body = self.rfile.read(size).decode()
                if self.path.startswith('/beacon/'):
                    page = json.loads(body)
                    ensure(self.headers.get('Origin') == receiver.origin and
                           tickets.get(self.path[len('/beacon/'):]) == page['path'], 'unissued browser beacon')
                    route = urlsplit(page['hash'].removeprefix('#'))
                    outer = parse_qs(page['query'].removeprefix('?'), keep_blank_values=True)
                    inner = parse_qs(route.query, keep_blank_values=True)
                    display_keys = ('uiLocale', 'uiLocaleSource', 'outer', 'range')
                    public = {'path': page['path'], 'route': route.path,
                              'query': {k: v for k, v in outer.items() if k in display_keys},
                              'hashQuery': {k: v for k, v in inner.items() if k in display_keys},
                              'userAgent': self.headers.get('User-Agent', '')}
                    callback = (inner if route.path else outer).get('callback', [])
                    receiver.log('browser-beacon', **public)
                    receiver.pages.append((public, callback))  # Private callback stays in memory.
                    return self.reply(200, {})
                if self.path != '/app/todo/action/add':
                    return self.reply(404, {})
                name = self.identity()
                ensure(name is not None, 'foreign credential on upload')
                ensure(self.headers.get_content_type() == 'application/x-www-form-urlencoded', 'wrong upload type')
                key = self.headers.get('Idempotency-Key')
                form = single_form(body)
                saved = queue(receiver.profile)
                partition = [row for row in saved if (row['backend'], row['account']) ==
                             (receiver.origin, receiver.accounts[name])]
                ensure(partition and (partition[0]['event_key'], partition[0]['form']) == (key, body),
                       'upload precedes commit, bypasses FIFO or uses the wrong credential')
                ensure(form['userId'] == str(receiver.accounts[name]) and form['title'] == '', 'wrong account or title')
                mode = receiver.mode
                hold = receiver.hold
                receiver.log('attempt', identity=name, key=key, mode=mode, head=partition[0],
                             partition=[row['event_key'] for row in partition])
                if mode == 'hold401' and hold is not None and not hold[0].is_set():
                    hold[0].set()
                    ensure(hold[1].wait(45), 'held 401 timed out before re-login')
                    try:
                        # EOF is positive evidence the previous HTTP client cancelled.
                        self.connection.setblocking(False)
                        try:
                            cancelled = self.connection.recv(1, socket.MSG_PEEK) == b''
                        except BlockingIOError:
                            cancelled = False
                        finally:
                            self.connection.setblocking(True)
                        hold[2].append('peer-closed' if cancelled else 'delivery-unconfirmed')
                        receiver.log('released-401', peer=hold[2][0])
                        return self.reply(401, {'code': 401})
                    finally:
                        hold[3].set()
                if mode != 'ack':
                    bad_code = mode == 'bad-code'
                    receiver.log('invalid-ack', key=key, reason='string-code' if bad_code else 'missing-code')
                    return self.reply(200, {'code': '1000'} if bad_code else {'ok': True})
                with closing(sqlite3.connect(receiver.ledger)) as db, db:
                    existing = db.execute('SELECT identity, account, form FROM accepted WHERE event_key=?', (key,)).fetchone()
                    receipt = (name, receiver.accounts[name], body)
                    ensure(existing is None or existing == receipt, 'idempotency key reused with different content')
                    if existing is None:
                        db.execute('INSERT INTO accepted VALUES (?,?,?,?)', (key, *receipt))
                receiver.log('valid-ack', identity=name, key=key)
                self.reply(200, {'code': 1000})

        self.server = ThreadingHTTPServer(('127.0.0.1', self.port), Handler)
        self.port = self.server.server_port
        self.worker = threading.Thread(target=self.server.serve_forever, kwargs={'poll_interval': .05}, daemon=True)
        self.worker.start()
        self.log('listening', origin=self.origin)

    def stop(self):
        if self.hold:
            self.hold[1].set()
        if self.server:
            self.server.shutdown()
            self.server.server_close()
            self.worker.join(3)
            self.server = None
            self.log('listener-closed')

    def accepted(self, name):
        return rows(self.ledger, 'SELECT * FROM accepted WHERE account=? ORDER BY rowid', (self.accounts[name],))

    def readback(self, name):
        with closing(HTTPConnection('127.0.0.1', self.port, timeout=4)) as conn:
            conn.request('GET', '/fixture/readback', headers={'Authorization': self.tokens[name]})
            response = conn.getresponse()
            ensure(response.status == 200, 'authorized readback failed')
            return json.loads(response.read())

    def page(self, path, since=0):
        if self.browser:
            self.browser.visit(self, path)
        return await_value(f'no browser JS beacon for {path}',
                           lambda: next((p for p in self.pages[since:] if p[0]['path'] == path), None))

    def finish_login(self, page, name):
        callbacks = page[1]
        ensure(len(callbacks) == 1, 'login page did not receive one callback')
        url = urlsplit(callbacks[0])
        query = parse_qs(url.query)
        ensure(url.scheme == 'http' and url.hostname == '127.0.0.1' and url.username is None and
               url.port and url.path == '/login' and not url.fragment and set(query) == {'state'} and
               len(query['state']) == 1, 'unexpected login callback target')
        with closing(HTTPConnection('127.0.0.1', url.port, timeout=8)) as conn:
            conn.request('GET', '/login?' + urlencode({'state': query['state'][0], 'token': self.tokens[name]}))
            response = conn.getresponse()
            response.read()
            ensure(response.status == 200, f'login callback returned {response.status}')
        self.log('login-completed', identity=name)
