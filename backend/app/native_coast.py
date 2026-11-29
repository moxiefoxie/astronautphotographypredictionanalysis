"""Indexed exact shoreline clipping, with a small memory cache and no new archive."""
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import threading
import numpy as np


class Coast:
    def __init__(self, workspace, cache_root):
        import shapefile
        self.workspace=Path(workspace);self.root=Path(cache_root)
        self.path=str(self.workspace/'shoreline_data/GSHHS_shp/f/GSHHS_f_L1.shp')
        self.local=threading.local()
        boxpath=self.root/'shoreline_boxes.npy'
        if boxpath.exists():self.boxes=np.load(boxpath)
        else:
            with shapefile.Reader(self.path) as r:self.boxes=np.array([s.bbox for s in r.iterShapes()])
            np.save(boxpath,self.boxes)

    @lru_cache(maxsize=128)
    def shape(self,index):
        import shapefile,shapely
        from shapely.geometry import shape
        if not hasattr(self.local,'reader'):self.local.reader=shapefile.Reader(self.path)
        g=shape(self.local.reader.shape(int(index)).__geo_interface__)
        return g if g.is_valid else shapely.make_valid(g)

    @lru_cache(maxsize=32)
    def clipped(self,bounds):
        import shapely
        from shapely.geometry import box
        extent=box(*bounds);x0,y0,x1,y1=bounds;b=self.boxes
        indices=np.flatnonzero((b[:,0]<=x1)&(b[:,2]>=x0)&(b[:,1]<=y1)&(b[:,3]>=y0))
        pieces=[self.shape(i).intersection(extent) for i in indices]
        return shapely.union_all([p for p in pieces if not p.is_empty])

    def land(self,row):
        import shapely
        from shapely.geometry import box
        c=np.asarray(json.loads(row.corners_latlon),float)
        extent=box(c[:,1].min()-.2,c[:,0].min()-.2,c[:,1].max()+.2,c[:,0].max()+.2)
        key=hashlib.sha256(str(extent.bounds).encode()).hexdigest()
        prior=self.workspace/'high_density_pixel_20261109/cache'/f'land_{key}.wkb'
        if prior.exists():return shapely.from_wkb(prior.read_bytes())
        return self.clipped(extent.bounds)
