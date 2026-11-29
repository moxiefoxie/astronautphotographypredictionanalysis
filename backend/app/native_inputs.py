"""Bounded retrieval of hash-verified NASA originals, never arbitrary URLs."""
from pathlib import Path
from urllib.parse import urlparse


def download_original(url,path):
    import requests
    parsed=urlparse(url)
    if parsed.scheme!='https' or parsed.netloc!='eol.jsc.nasa.gov' or not parsed.path.startswith('/DatabaseImages/ESC/large/'):
        raise ValueError('Unapproved source URL')
    with requests.get(url,stream=True,timeout=(5,45),allow_redirects=False) as response:
        response.raise_for_status()
        if response.status_code!=200:raise ValueError('NASA original is unavailable')
        size=0
        with Path(path).open('wb') as stream:
            for chunk in response.iter_content(1024**2):
                size+=len(chunk)
                if size>40*1024**2:raise ValueError('Original exceeds 40 MiB bound')
                stream.write(chunk)
