import unittest
from fastapi.testclient import TestClient
from app import native_public

class PublicBoundaryTest(unittest.TestCase):
    def setUp(self):
        native_public.requests.clear()
        native_public.global_generation.clear()
    def test_whitelist_rejects_private_routes(self):
        with TestClient(native_public.app) as client:
            for path in ['/api/photos', '/map-api/docs', '/map-api/openapi.json', '/.env', '/assets/a.jpg']:
                self.assertEqual(client.get(path).status_code,404)
            self.assertEqual(client.delete('/map-api/maps/ISS074-E-647672').status_code,405)
            self.assertEqual(client.post('/map-api/maps/ISS074-E-647672',content='payload').status_code,413)
    def test_per_visitor_and_global_generation_limits(self):
        for _ in range(12):self.assertTrue(native_public.permit('visitor-a','POST',10))
        self.assertFalse(native_public.permit('visitor-a','POST',10))
        for _ in range(12):self.assertTrue(native_public.permit('visitor-b','POST',10))
        for _ in range(6):self.assertTrue(native_public.permit('visitor-c','POST',10))
        self.assertFalse(native_public.permit('visitor-d','POST',10))
        self.assertTrue(native_public.permit('visitor-a','POST',71))
