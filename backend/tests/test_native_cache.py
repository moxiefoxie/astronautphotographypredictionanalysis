import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from fastapi.testclient import TestClient
from app.native_cache import MapCache, CacheLimit
from app import native_service
from app.native_worker import run_one


class NativeCacheTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.cache = MapCache(Path(self.temp.name) / 'maps.sqlite', 'v1', max_bytes=10, max_pending=2, daily_limit=5)

    def tearDown(self):
        self.temp.cleanup()

    def ready(self, photo, payload=b'123456', digest='abc'):
        self.cache.request(photo)
        job = self.cache.claim()
        self.assertEqual(job[0], photo)
        self.cache.finish(*job, {'compressed_sha256': digest}, payload)

    def test_lru_eviction_and_refetch(self):
        self.ready('a', b'1111')
        self.ready('b', b'2222')
        self.assertEqual(self.cache.payload('a', 'abc'), b'1111')
        self.ready('c', b'3333')
        self.assertEqual(self.cache.status('b')['state'], 'missing')
        self.assertEqual(self.cache.status('a')['state'], 'ready')
        self.assertEqual(self.cache.usage()['bytes'], 8)
        self.assertIsNone(self.cache.payload('a', 'wrong'))
        self.ready('b', b'4444')
        self.assertLessEqual(self.cache.usage()['bytes'], 10)

    def test_dedup_pending_budget_and_atomic_claim(self):
        for _ in range(8):
            self.assertEqual(self.cache.request('a'), 'queued')
        self.cache.request('b')
        with self.assertRaises(CacheLimit):
            self.cache.request('c')
        self.assertEqual(self.cache.claim()[0], 'a')
        self.assertEqual(self.cache.claim()[0], 'b')
        self.assertIsNone(self.cache.claim())
        with self.cache.connection() as db:
            self.assertEqual(db.execute('SELECT requests FROM budget').fetchone()[0], 2)

    def test_restart_fences_old_completions(self):
        self.cache.request('a')
        old = self.cache.claim()
        self.cache.recover()
        new = self.cache.claim()
        self.assertFalse(self.cache.finish(*old, {'compressed_sha256': 'old'}, b'1'))
        self.assertTrue(self.cache.finish(*new, {'compressed_sha256': 'new'}, b'2'))
        self.assertEqual(self.cache.payload('a', 'new'), b'2')

    def test_failure_and_oversize_preserve_other_maps(self):
        self.ready('a')
        self.cache.request('b')
        class Predictor:
            def generate(self, photo):
                return {'compressed_sha256': 'large'}, b'1'*11
        with self.assertLogs(level='ERROR'):
            run_one(self.cache, Predictor())
        self.assertEqual(self.cache.status('b')['state'], 'failed')
        self.assertEqual(self.cache.status('a')['state'], 'ready')
        self.assertEqual(self.cache.usage()['bytes'], 6)

    def test_namespace_invalidates_model_outputs(self):
        self.ready('a')
        other = MapCache(self.cache.path, 'v2', max_bytes=10)
        self.assertEqual(other.status('a')['state'], 'missing')
        other.recover()
        self.assertEqual(other.usage()['bytes'], 0)

    def test_daily_budget_survives_restart(self):
        cache = MapCache(self.cache.path, 'v1', max_bytes=10, daily_limit=1)
        cache.request('a')
        cache.finish(*cache.claim(), error='failed')
        restarted = MapCache(self.cache.path, 'v1', max_bytes=10, daily_limit=1)
        with self.assertRaises(CacheLimit):
            restarted.request('a')

    def test_service_offline_cached_unknown_and_evicted(self):
        with patch.object(native_service, 'resources', return_value=(None, None, {}, {'a': {}, 'b': {}}, self.cache)):
            with TestClient(native_service.app) as client:
                self.assertEqual(client.post('/map-api/maps/missing').status_code, 404)
                self.assertEqual(client.post('/map-api/maps/a').status_code, 503)
                self.cache.heartbeat()
                self.assertEqual(client.post('/map-api/maps/a').status_code, 202)
                self.cache.finish(*self.cache.claim(), {'compressed_sha256': 'abc'}, b'123456')
                with self.cache.connection() as db:
                    db.execute('DELETE FROM worker')
                self.assertEqual(client.get('/map-api/maps/a').json()['state'], 'ready')
                response = client.get('/map-api/maps/a/values/abc.f32.gz')
                self.assertEqual(response.content, b'123456')
                self.assertNotIn('content-encoding', response.headers)
                self.ready('b')
                self.assertEqual(client.get('/map-api/maps/a/values/abc.f32.gz').status_code, 410)


if __name__ == '__main__':
    unittest.main()
