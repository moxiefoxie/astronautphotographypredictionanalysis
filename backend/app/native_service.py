"""Separate map service: uvicorn app.native_service:app --port 8011.

Run app.native_worker alongside it on the same persistent host. This service
does not load Torch or connect to the dashboard/Supabase database.
"""
import os
import re
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from .native_cache import CacheLimit

from .native_runtime import resources


def known(photo_id):
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,100}', photo_id):
        raise HTTPException(404, 'Photo is not in the verified map catalog')
    result = resources()
    if photo_id not in result[3]:
        raise HTTPException(404, 'Photo is not in the verified map catalog')
    return result


app = FastAPI(title='APPA on-demand maps', docs_url='/map-api/docs', openapi_url='/map-api/openapi.json')
app.add_middleware(CORSMiddleware,
    allow_origins=[s.strip() for s in os.environ.get('NATIVE_MAP_ALLOWED_ORIGINS',
        'http://localhost:5173,http://127.0.0.1:5173').split(',') if s.strip()],
    allow_methods=['GET', 'POST'], allow_headers=['Content-Type'])


@app.get('/map-api/health')
def health():
    _, contract, _, ready, cache = resources()
    checkpoint = contract.get('checkpoint_path', 'high_density_pixel_20261109/model.pt')
    return {'worker_available': cache.alive(), 'cache': cache.usage(),
            'photos': len(ready), 'run_id': contract['run_id'],
            'checkpoint_sha256': contract['source_hashes'][checkpoint]}


@app.get('/map-api/maps/{photo_id}')
def status(photo_id: str):
    *_, cache = known(photo_id)
    return {**cache.status(photo_id), 'worker_available': cache.alive()}


@app.post('/map-api/maps/{photo_id}', status_code=202)
def request(photo_id: str):
    *_, cache = known(photo_id)
    if cache.status(photo_id)['state'] == 'ready':
        return status(photo_id)
    if not cache.alive():
        raise HTTPException(503, 'Map worker is offline. The photograph and saved results are still available.')
    try:
        cache.request(photo_id)
    except CacheLimit as exc:
        raise HTTPException(429, str(exc), headers={'Retry-After': '60'}) from exc
    return status(photo_id)


@app.get('/map-api/maps/{photo_id}/values/{digest}.f32.gz')
def values(photo_id: str, digest: str):
    *_, cache = known(photo_id)
    payload = cache.payload(photo_id, digest)
    if payload is None:
        raise HTTPException(410, 'Map was evicted or replaced. Request it again.')
    # No Content-Encoding: these are explicit .gz bytes, verified and decoded in the browser.
    return Response(payload, media_type='application/gzip', headers={
        'Cache-Control': 'private, max-age=3600',
        'Content-Disposition': f'attachment; filename="{photo_id}.f32.gz"',
        'X-Content-Type-Options': 'nosniff'})
