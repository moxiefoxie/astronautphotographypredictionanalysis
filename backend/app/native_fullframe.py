"""One differentiable full-photo path for training, validation and map serving.

Keep the v2 geometry and native resolution. No region crops, resizing, or
display masks enter the forward pass; reference regions only define loss pools.
"""
import numpy as np

PATH_VERSION = 'shared-fullframe-v3'


def region_slices(bounds, shape):
    h, w = shape
    b = np.asarray(bounds, dtype=float)
    if b.shape != (4,) or not np.isfinite(b).all() or (b < 0).any() or (b > 1).any():
        raise ValueError('Region bounds must be finite normalized coordinates')
    x0, y0, x1, y1 = np.rint(b * [w, h, w, h]).astype(int)
    if x1 <= x0 or y1 <= y0:
        raise ValueError('Region has no native pixels')
    return slice(y0, y1), slice(x0, x1)


def input_tensor(image, device, max_pixels=4_000_000):
    import torch
    a = np.asarray(image)
    if a.dtype != np.uint8 or a.ndim != 3 or a.shape[2] != 3 or min(a.shape[:2]) < 1:
        raise ValueError('Expected a nonempty native uint8 RGB photograph')
    h, w = a.shape[:2]
    if h*w > max_pixels:
        raise ValueError('Full photo exceeds the configured memory bound')
    padded = np.pad(a, ((16, 16+(-h) % 32), (16, 16+(-w) % 32), (0, 0)), mode='edge')
    return torch.from_numpy(padded.transpose(2, 0, 1).copy()).float().unsqueeze(0).to(device)/255


def forward_photo(model, image, device, max_pixels=4_000_000):
    """Gradients remain enabled for learning; caller controls model.train/eval."""
    h, w = image.shape[:2]
    prediction = model(input_tensor(image, device, max_pixels))[0, :, 16:16+h, 16:16+w]
    if tuple(prediction.shape) != (2, h, w):
        raise ValueError('Model must produce two channels at native resolution')
    return prediction


def pool_regions(prediction, bounds):
    """Identical half-open pixel bounds and log-space means for both paths."""
    import torch
    if prediction.ndim != 3 or prediction.shape[0] != 2:
        raise ValueError('Expected channel-first native predictions')
    values = []
    for bound in bounds:
        y, x = region_slices(bound, prediction.shape[1:])
        values.append(prediction[:, y, x].mean((-2, -1)))
    if not values:
        raise ValueError('At least one supervised region is required')
    return torch.stack(values)


def predict_photo(model, image, device, max_pixels=4_000_000):
    import torch
    if model.training:
        raise ValueError('Serving requires model.eval()')
    with torch.inference_mode():
        prediction = forward_photo(model, image, device, max_pixels)
        if not torch.isfinite(prediction).all():
            raise ValueError('Nonfinite model output')
        return prediction.cpu().numpy()
