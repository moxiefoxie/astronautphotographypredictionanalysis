"""Tiny lossless water-support masks; these contain no predicted values."""
import gzip
import hashlib
from pathlib import Path
import numpy as np


def save_support(source,photo_id,mask):
    payload=gzip.compress(np.packbits(mask.reshape(-1)).tobytes(),mtime=0)
    digest=hashlib.sha256(payload).hexdigest()
    name=f'{photo_id}-{digest[:16]}.bits.gz'
    folder=Path(source)/'support';folder.mkdir(exist_ok=True)
    path=folder/name
    if not path.exists():path.write_bytes(payload)
    return {'support_mask_file':name,'support_mask_sha256':digest,'support_mask_bytes':len(payload),
            'support_mask_encoding':'gzip-packbits-big-v1'}


def load_support(source,receipt):
    if receipt.get('support_mask_encoding')!='gzip-packbits-big-v1':raise ValueError('Unknown support-mask format')
    name=receipt['support_mask_file']
    if Path(name).name!=name:raise ValueError('Invalid support-mask path')
    payload=(Path(source)/'support'/name).read_bytes()
    if hashlib.sha256(payload).hexdigest()!=receipt['support_mask_sha256']:raise ValueError('Verified support mask changed')
    count=receipt['height']*receipt['width'];raw=gzip.decompress(payload)
    if len(raw)!=(count+7)//8:raise ValueError('Support-mask dimensions changed')
    return np.unpackbits(np.frombuffer(raw,dtype='uint8'),count=count).reshape(receipt['height'],receipt['width']).astype(bool)
