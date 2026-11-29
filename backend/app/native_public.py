"""Narrow public boundary for the approved catalog; no database/API proxy.

Run on a separate loopback port behind Cloudflare Tunnel. The existing local
service remains private. Requests only access the bounded map cache and queue.
"""
from collections import OrderedDict, deque
import re
import time
from starlette.responses import JSONResponse
from fastapi import FastAPI
from .native_service import app as local_app

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(local_app.router)

ROUTE = re.compile(r'^/map-api/maps/[A-Za-z0-9_-]{1,100}(?:/values/[a-f0-9]{64}\.f32\.gz)?$')
requests = OrderedDict()
global_generation = deque()


def permit(ip, method, now):
    key = (ip, method)
    if key not in requests:
        if len(requests) >= 2048:
            requests.popitem(last=False)
        requests[key] = deque()
    hits = requests[key]
    requests.move_to_end(key)
    while hits and now-hits[0] >= 60:
        hits.popleft()
    if len(hits) >= (12 if method == 'POST' else 180):
        return False
    if method == 'POST':
        while global_generation and now-global_generation[0] >= 60:
            global_generation.popleft()
        if len(global_generation) >= 30:
            return False
        global_generation.append(now)
    hits.append(now)
    return True


@app.middleware('http')
async def public_boundary(request, call_next):
    path = request.url.path
    match = ROUTE.fullmatch(path)
    if path != '/map-api/health' and not match:
        return JSONResponse({'detail':'Not found'}, status_code=404)
    allowed = {'GET','OPTIONS'}
    if match and '/values/' not in path:
        allowed.add('POST')
    if request.method not in allowed:
        return JSONResponse({'detail':'Method not allowed'}, status_code=405)
    if request.headers.get('content-length', '0') != '0' or request.headers.get('transfer-encoding'):
        return JSONResponse({'detail':'Request bodies are not accepted'}, status_code=413)
    # This service binds to loopback; Cloudflare supplies the visitor IP.
    ip = request.headers.get('cf-connecting-ip', request.client.host)[:64]
    if not permit(ip, request.method, time.monotonic()):
        return JSONResponse({'detail':'Map request limit reached. Please try again shortly.'},
                            status_code=429, headers={'Retry-After':'60'})
    response = await call_next(request)
    response.headers['X-Content-Type-Options'] = 'nosniff'
    return response
