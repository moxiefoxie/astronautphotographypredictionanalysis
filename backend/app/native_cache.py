"""Worker-local, byte-bounded map cache and durable queue. No Supabase writes."""
from contextlib import contextmanager
import json
from pathlib import Path
import sqlite3
import time
import uuid


class CacheLimit(Exception):
    pass


class MapCache:
    def __init__(self, path, namespace, max_bytes=250_000_000, max_pending=16, daily_limit=500):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.namespace = namespace
        self.max_bytes = int(max_bytes)
        self.max_pending = int(max_pending)
        self.daily_limit = int(daily_limit)
        if min(self.max_bytes, self.max_pending, self.daily_limit) <= 0:
            raise ValueError('Cache limits must be positive')
        with self.connection() as db:
            # FULL vacuum reclaims deleted blobs; use rollback journal to avoid an unbounded WAL.
            db.execute('PRAGMA auto_vacuum=FULL')
            db.executescript('''
                CREATE TABLE IF NOT EXISTS maps (
                    namespace TEXT NOT NULL, photo_id TEXT NOT NULL, state TEXT NOT NULL,
                    touched REAL NOT NULL, token TEXT, manifest TEXT, payload BLOB,
                    size INTEGER NOT NULL DEFAULT 0, error TEXT,
                    PRIMARY KEY(namespace, photo_id));
                CREATE TABLE IF NOT EXISTS worker (id INTEGER PRIMARY KEY CHECK(id=1), namespace TEXT, heartbeat REAL);
                CREATE TABLE IF NOT EXISTS budget (day TEXT PRIMARY KEY, requests INTEGER NOT NULL);
            ''')
            db.execute('BEGIN IMMEDIATE')
            self._evict(db, 0)

    @contextmanager
    def connection(self):
        db = sqlite3.connect(self.path, timeout=30)
        db.row_factory = sqlite3.Row
        try:
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()

    def heartbeat(self):
        with self.connection() as db:
            db.execute('INSERT OR REPLACE INTO worker VALUES (1,?,?)', (self.namespace, time.time()))

    def alive(self):
        with self.connection() as db:
            row = db.execute('SELECT * FROM worker WHERE id=1').fetchone()
            return bool(row and row['namespace'] == self.namespace and time.time()-row['heartbeat'] < 30)

    def status(self, photo_id):
        with self.connection() as db:
            row = db.execute('SELECT state,manifest,error FROM maps WHERE namespace=? AND photo_id=?',
                             (self.namespace, photo_id)).fetchone()
            if not row:
                return {'state': 'missing'}
            if row['state'] == 'ready':
                db.execute('UPDATE maps SET touched=? WHERE namespace=? AND photo_id=?',
                           (time.time(), self.namespace, photo_id))
            return {'state': row['state'], 'manifest': json.loads(row['manifest']) if row['manifest'] else None,
                    'error': row['error']}

    def request(self, photo_id):
        now = time.time()
        day = time.strftime('%Y-%m-%d', time.gmtime(now))
        with self.connection() as db:
            db.execute('BEGIN IMMEDIATE')
            row = db.execute('SELECT state FROM maps WHERE namespace=? AND photo_id=?',
                             (self.namespace, photo_id)).fetchone()
            if row and row['state'] in ('queued', 'running', 'ready'):
                return row['state']
            pending = db.execute("SELECT count(*) FROM maps WHERE namespace=? AND state IN ('queued','running')",
                                 (self.namespace,)).fetchone()[0]
            used = db.execute('SELECT requests FROM budget WHERE day=?', (day,)).fetchone()
            if pending >= self.max_pending:
                raise CacheLimit('Map queue is full. Please try again later.')
            if used and used[0] >= self.daily_limit:
                raise CacheLimit('Daily map-generation limit reached. Cached maps remain available.')
            db.execute('DELETE FROM budget WHERE day < ?', (day,))
            db.execute('INSERT INTO budget VALUES (?,1) ON CONFLICT(day) DO UPDATE SET requests=requests+1', (day,))
            db.execute('INSERT OR REPLACE INTO maps(namespace,photo_id,state,touched) VALUES (?,?,?,?)',
                       (self.namespace, photo_id, 'queued', now))
        return 'queued'

    def recover(self):
        """Call only while holding the exclusive worker lock."""
        with self.connection() as db:
            db.execute('DELETE FROM maps WHERE namespace <> ?', (self.namespace,))
            db.execute("UPDATE maps SET state='queued',token=NULL WHERE state='running' AND namespace=?", (self.namespace,))

    def claim(self):
        with self.connection() as db:
            db.execute('BEGIN IMMEDIATE')
            row = db.execute("SELECT photo_id FROM maps WHERE namespace=? AND state='queued' ORDER BY touched LIMIT 1",
                             (self.namespace,)).fetchone()
            if not row:
                return None
            token = uuid.uuid4().hex
            db.execute("UPDATE maps SET state='running',token=? WHERE namespace=? AND photo_id=?",
                       (token, self.namespace, row['photo_id']))
            return row['photo_id'], token

    def _evict(self, db, incoming):
        used = db.execute('SELECT coalesce(sum(size),0) FROM maps').fetchone()[0]
        for row in db.execute("SELECT namespace,photo_id,size FROM maps WHERE state='ready' ORDER BY touched").fetchall():
            if used + incoming <= self.max_bytes:
                break
            db.execute('DELETE FROM maps WHERE namespace=? AND photo_id=?', (row['namespace'], row['photo_id']))
            used -= row['size']

    def finish(self, photo_id, token, manifest=None, payload=None, error=None):
        size = len(payload) if payload else 0
        if not error and (not payload or size > self.max_bytes):
            raise CacheLimit('Map exceeds the configured cache capacity')
        with self.connection() as db:
            db.execute('BEGIN IMMEDIATE')
            current = db.execute("SELECT token FROM maps WHERE namespace=? AND photo_id=? AND state='running'",
                                 (self.namespace, photo_id)).fetchone()
            if not current or current['token'] != token:
                return False
            self._evict(db, size)
            db.execute('UPDATE maps SET state=?,touched=?,manifest=?,payload=?,size=?,error=?,token=NULL '
                       'WHERE namespace=? AND photo_id=?',
                       ('failed' if error else 'ready', time.time(), json.dumps(manifest) if manifest else None,
                        payload, size, error, self.namespace, photo_id))
        return True

    def payload(self, photo_id, digest):
        with self.connection() as db:
            row = db.execute("SELECT payload,manifest FROM maps WHERE namespace=? AND photo_id=? AND state='ready'",
                             (self.namespace, photo_id)).fetchone()
            if not row or json.loads(row['manifest'])['compressed_sha256'] != digest:
                return None
            db.execute('UPDATE maps SET touched=? WHERE namespace=? AND photo_id=?',
                       (time.time(), self.namespace, photo_id))
            return row['payload']

    def usage(self):
        with self.connection() as db:
            row = db.execute("SELECT count(*) AS maps,coalesce(sum(size),0) AS bytes FROM maps WHERE state='ready'").fetchone()
            return dict(row) | {'limit_bytes': self.max_bytes}
