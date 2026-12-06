#!/usr/bin/env python3
"""Persistent loopback backend for the TimeReview desktop and local Vue report."""
import argparse
from contextlib import closing
from datetime import date, datetime, timedelta
import json
import os
from pathlib import Path
import re
import secrets
import signal
import sqlite3
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit
from zoneinfo import ZoneInfo

sys.dont_write_bytecode = True
from receiver import queue, rows, single_form

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_STATE = ROOT / '.runtime/tests/timereview-migration/dev-server'
ACCOUNT_IDS = (42, 43)
FORM_FIELDS = {'from', 'title', 'hwnd', 'name', 'path', 'userId', 'createTime',
               'timestamp', 'duration', 'app'}
ACTIVITY = '/app/todo/action/add'
LOGIN = '/app/user/login/loginSimple'
TASK_PAGE = '/app/todo/task/page'
READ_ROUTES = {'/app/todo/action/config', '/app/todo/action/days', '/app/todo/exe/dict',
               '/app/user/info/person'}
ACK_MODES = {'ack', 'missing-code', 'string-code'}
EXPIRE = 86400


class RequestError(Exception):
    def __init__(self, status, message):
        self.status = status
        super().__init__(message)


def trace(event, **fields):
    print(json.dumps({'event': event, **fields}, ensure_ascii=False), flush=True)


def valid_date(value):
    if not re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}', value):
        raise ValueError('expected YYYY-MM-DD')
    return date.fromisoformat(value)


def decimal(value, maximum):
    if not re.fullmatch(r'[0-9]{1,16}', value) or int(value) > maximum:
        raise ValueError('invalid numeric field')
    return int(value)


def desktop_form(body, account):
    form = single_form(body)
    if set(form) != FORM_FIELDS:
        raise ValueError('invalid desktop form fields')
    if decimal(form['userId'], 2147483647) != account:
        raise RequestError(403, 'form account differs from authorization')
    wall = form['createTime']
    if not re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}', wall):
        raise ValueError('expected six fractional digits in createTime')
    datetime.fromisoformat(wall)
    return {
        'userId': account, 'createTime': wall, 'title': form['title'], 'path': form['path'],
        'name': form['name'], 'timestamp': decimal(form['timestamp'], 253402300799999),
        'duration': decimal(form['duration'], 32767), 'app': decimal(form['app'], 3),
        'action': None, 'ext': None,
    }


class Ledger:
    def __init__(self, state):
        self.path = state / 'timereview-server.sqlite'
        with self.connect() as db:
            db.executescript('''
                CREATE TABLE IF NOT EXISTS account (
                    id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE,
                    password TEXT NOT NULL, token TEXT NOT NULL UNIQUE, refresh TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS activity (
                    event_key TEXT PRIMARY KEY, account INTEGER NOT NULL,
                    create_time TEXT NOT NULL, form TEXT NOT NULL, payload TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS activity_day ON activity (account, create_time);
            ''')
            with db:
                for index, account in enumerate(ACCOUNT_IDS):
                    db.execute('INSERT OR IGNORE INTO account VALUES (?, ?, ?, ?, ?)',
                               (account, f'timereview-{"ab"[index]}', secrets.token_urlsafe(15),
                                secrets.token_urlsafe(32), secrets.token_urlsafe(32)))

    def connect(self):
        return closing(sqlite3.connect(self.path, timeout=5))

    def authenticate(self, token):
        result = rows(self.path, 'SELECT id, username FROM account WHERE token=?', (token,))
        if not result:
            raise RequestError(401, 'valid local authorization required')
        return result[0]

    def login(self, credentials):
        if not all(isinstance(credentials.get(key), str) for key in ('username', 'password')):
            raise RequestError(401, 'invalid local login')
        result = rows(self.path, 'SELECT token, refresh FROM account WHERE username=? AND password=?',
                      (credentials['username'], credentials['password']))
        if not result:
            raise RequestError(401, 'invalid local login')
        return {'token': result[0]['token'], 'refreshToken': result[0]['refresh'],
                'expire': EXPIRE, 'refreshExpire': EXPIRE}

    def accept(self, key, body, event):
        account = event['userId']
        with self.connect() as db, db:
            db.execute('BEGIN IMMEDIATE')
            previous = db.execute('SELECT account, form FROM activity WHERE event_key=?', (key,)).fetchone()
            if previous is not None and previous != (account, body):
                raise RequestError(409, 'conflicting event key')
            if previous is None:
                db.execute('INSERT INTO activity VALUES (?, ?, ?, ?, ?)',
                           (key, account, event['createTime'], body, json.dumps(event, ensure_ascii=False)))
            count = db.execute('SELECT count(*) FROM activity WHERE account=?', (account,)).fetchone()[0]
        return previous is None, count

    def day(self, account, day):
        start = day.isoformat() + ' 00:00:00.000000'
        end = (day + timedelta(days=1)).isoformat() + ' 00:00:00.000000'
        result = rows(self.path, '''SELECT event_key, payload FROM activity WHERE account=?
                                    AND create_time>=? AND create_time<?
                                    ORDER BY create_time DESC, rowid DESC''', (account, start, end))
        return [dict(json.loads(row['payload']), eventKey=row['event_key'], type=0) for row in result]


class LocalServer(ThreadingHTTPServer):
    def __init__(self, port, state, observe_queue):
        super().__init__(('127.0.0.1', port), Handler)
        self.origin = f'http://127.0.0.1:{self.server_port}'
        self.ledger = Ledger(state)
        self.ack_file = state / 'ack-mode'
        self.observe_queue = observe_queue

    def ack_mode(self):
        try:
            value = self.ack_file.read_text(encoding='ascii').strip()
        except FileNotFoundError:
            return 'ack'
        if value not in ACK_MODES:
            raise RequestError(503, 'invalid ack-mode file')
        return value

    def inspect_queue(self, account, key, body):
        if self.observe_queue is None:
            return None
        partition = [row for row in queue(self.observe_queue)
                     if (row['backend'], row['account']) == (self.origin, account)]
        if partition and (partition[0]['event_key'], partition[0]['form']) == (key, body):
            return key
        if rows(self.ledger.path, 'SELECT 1 FROM activity WHERE event_key=?', (key,)):
            return None  # A direct, post-checkpoint retry can still be idempotent.
        raise RequestError(409, 'upload did not match the durable queue head')


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass  # The frontend and desktop may send credentials or callback state.

    def reply(self, data, status=200):
        body = json.dumps(data, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.end_headers()
        self.wfile.write(body)

    def body(self, expected):
        if self.headers.get_content_type() != expected:
            raise RequestError(415, 'expected ' + expected)
        length = decimal(self.headers.get('Content-Length', ''), 16384)
        if not length:
            raise ValueError('empty request')
        self.connection.settimeout(5)
        data = self.rfile.read(length)
        if len(data) != length:
            raise ValueError('incomplete request')
        return data.decode('utf-8')

    def do_GET(self):
        self.dispatch()

    def do_POST(self):
        self.dispatch()

    def dispatch(self):
        try:
            host = self.headers.get('Host')
            origin = self.headers.get('Origin')
            if host not in {f'127.0.0.1:{self.server.server_port}', '127.0.0.1:19100'} or \
                    origin not in {None, self.server.origin, 'http://127.0.0.1:19100'}:
                raise RequestError(403, 'local development host required')
            target = urlsplit(self.path)
            route = target.path
            if self.command == 'GET' and route == '/health':
                return self.reply({'status': 'ready', 'service': 'timereview-local'})
            if self.command == 'POST' and route == LOGIN:
                credentials = json.loads(self.body('application/json'))
                if not isinstance(credentials, dict):
                    raise ValueError('invalid login body')
                return self.reply({'code': 1000, 'data': self.server.ledger.login(credentials)})
            if self.command == 'POST' and route in {ACTIVITY, TASK_PAGE}:
                account = self.server.ledger.authenticate(self.headers.get('Authorization'))
                if route == ACTIVITY:
                    return self.activity(account)
                query = json.loads(self.body('application/json'))
                if not isinstance(query, dict):
                    raise ValueError('invalid task page query')
                return self.reply({'code': 1000, 'data': {'list': [], 'pagination': {
                    'page': query.get('page', 1), 'size': query.get('size', 1000), 'total': 0,
                }}})
            if self.command == 'GET' and route in READ_ROUTES:
                account = self.server.ledger.authenticate(self.headers.get('Authorization'))
                return self.readback(target, account)
            raise RequestError(404, 'route outside local TimeReview contract')
        except RequestError as error:
            self.reply({'code': error.status, 'message': str(error)}, error.status)
        except (ValueError, OverflowError):
            self.reply({'code': 400, 'message': 'invalid request'}, 400)
        except (ConnectionError, TimeoutError):
            pass
        except (OSError, sqlite3.Error) as error:
            trace('storage-error', type=type(error).__name__)
            self.reply({'code': 503, 'message': 'local storage unavailable'}, 503)

    def readback(self, target, account):
        user_id, name = account['id'], account['username']
        query = parse_qs(target.query, keep_blank_values=True)
        if target.path == '/app/user/info/person':
            data = {'id': user_id, 'username': name, 'nickName': name}
        elif target.path == '/app/todo/action/config':
            data = {'userId': user_id, 'username': name, 'index': user_id, 'precision': 6,
                    'progressBefore': 70, 'productivityNormal': 65}
        elif target.path == '/app/todo/exe/dict':
            data = {}
        else:
            values = query.get('day', [])
            if len(values) != 1:
                raise ValueError('one day is required')
            day = datetime.now(ZoneInfo('Asia/Shanghai')).date() if values[0] == 'today' else valid_date(values[0])
            data = {'dict': {}, 'list': self.server.ledger.day(user_id, day)}
            trace('days', account=user_id, day=day.isoformat(), rows=len(data['list']))
        self.reply({'code': 1000, 'data': data})

    def activity(self, account):
        body = self.body('application/x-www-form-urlencoded')
        event = desktop_form(body, account['id'])
        key = self.headers.get('Idempotency-Key', '')
        if not re.fullmatch(r'[A-Za-z0-9_-]{1,128}', key):
            raise ValueError('invalid event key')
        head = self.server.inspect_queue(account['id'], key, body)
        evidence = {'key': key, 'createTime': event['createTime'], 'timestamp': event['timestamp'],
                    'account': account['id'], 'titleEmpty': event['title'] == '', 'queueHead': head}
        mode = self.server.ack_mode()
        if mode != 'ack':
            trace('invalid-ack', mode=mode, **evidence)
            return self.reply({'code': '1000'} if mode == 'string-code' else {'ok': True})
        inserted, count = self.server.ledger.accept(key, body, event)
        trace('committed', **evidence, inserted=inserted, rows=count)
        self.reply({'code': 1000})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=18001, help='loopback port (default: 18001)')
    parser.add_argument('--state', type=Path, default=DEFAULT_STATE, help='database and ACK control directory')
    parser.add_argument('--observe-queue', type=Path, help='independently observe an isolated client profile before ACK')
    args = parser.parse_args()
    runtime = (ROOT / '.runtime').resolve()
    state = args.state.resolve()
    profile = args.observe_queue and args.observe_queue.resolve()
    if not state.is_relative_to(runtime) or state == runtime or (profile and not profile.is_relative_to(runtime)):
        parser.error('state and observed profile must be isolated directories in this repository’s .runtime')
    if not 1 <= args.port <= 65535:
        parser.error('expected a port between 1 and 65535')
    os.umask(0o077)
    state.mkdir(mode=0o700, parents=True, exist_ok=True)

    def stop(*_):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, stop)
    try:
        with LocalServer(args.port, state, profile) as server:
            trace('listening', origin=server.origin, database=str(server.ledger.path))
            server.serve_forever(poll_interval=.1)
    except KeyboardInterrupt:
        trace('stopped')


if __name__ == '__main__':
    main()
