"""Small pointwise color regression with the same regional support as dense maps."""
import numpy as np
from .native_fullframe import region_slices

FEATURE_VERSION = 'rgb-ratios-v1'
FEATURE_NAMES = ['red','green','blue','brightness','saturation',
                 'red_chroma','green_chroma','log_blue_green','log_green_red']
FEATURE_SETS = {'rgb': [0,1,2], 'color': list(range(len(FEATURE_NAMES)))}


def pixel_features(image):
    if image.dtype != np.uint8 or image.ndim != 3 or image.shape[2] != 3:
        raise ValueError('Expected native uint8 RGB')
    rgb=image.astype(np.float64)/255
    r,g,b=np.moveaxis(rgb,-1,0);bright=rgb.max(-1)
    chroma=rgb/(rgb.sum(-1,keepdims=True)+1e-6)
    return np.stack([r,g,b,bright,(bright-rgb.min(-1))/(bright+1e-6),
                     chroma[...,0],chroma[...,1],np.log10((b+.02)/(g+.02)),
                     np.log10((g+.02)/(r+.02))],axis=-1)


def region_features(image,bounds):
    # These are averages of pointwise features, not nonlinear transforms of
    # region averages. Thus linear training predictions equal pooled map values.
    f=pixel_features(image)
    return np.stack([f[region_slices(b,image.shape[:2])].mean((0,1)) for b in bounds])


def predict_features(model, features):
    if model['feature_version'] != FEATURE_VERSION:
        raise ValueError('Unsupported color feature version')
    x=np.asarray(features)[...,model['feature_indices']]
    return ((x-np.asarray(model['feature_mean']))/np.asarray(model['feature_scale'])) @ np.asarray(model['coefficients']) + np.asarray(model['intercept'])


def predict_map(model,image):
    return np.moveaxis(predict_features(model,pixel_features(image)),-1,0)
