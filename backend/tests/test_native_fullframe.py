import unittest
try:
    import numpy as np
    import torch
except ImportError:
    torch=None


@unittest.skipIf(torch is None,'Run with the ML environment for Torch gradient/parity checks')
class SharedFullframeTests(unittest.TestCase):
    def test_training_and_serving_share_context_and_gradients(self):
        from app.native_fullframe import forward_photo,predict_photo,pool_regions
        class ContextModel(torch.nn.Module):
            def __init__(self):
                super().__init__();self.gain=torch.nn.Parameter(torch.tensor(1.3))
            def forward(self,x):
                return self.gain*(x[:,:2]+x.mean((1,2,3),keepdim=True))
        model=ContextModel().eval();image=np.random.default_rng(9).integers(0,256,(67,91,3),dtype=np.uint8)
        bounds=[[0,0,.5,.5],[.5,.5,1,1]]
        p=forward_photo(model,image,'cpu');served=predict_photo(model,image,'cpu')
        np.testing.assert_array_equal(p.detach().numpy(),served)
        pooled=pool_regions(p,bounds);pooled.square().mean().backward()
        self.assertTrue(torch.isfinite(model.gain.grad));self.assertGreater(abs(model.gain.grad.item()),0)
        np.testing.assert_allclose(pooled.detach(),pool_regions(torch.from_numpy(served),bounds))

    def test_memory_and_bounds_fail_closed(self):
        from app.native_fullframe import input_tensor,region_slices
        with self.assertRaisesRegex(ValueError,'memory bound'):input_tensor(np.zeros((40,40,3),dtype=np.uint8),'cpu',100)
        for bounds in [[0,0,0,1],[-.1,0,1,1],[0,0,float('nan'),1]]:
            with self.assertRaises(ValueError):region_slices(bounds,(50,50))

    def test_color_maps_pool_to_the_fitted_features(self):
        from app.native_color import region_features,predict_features,predict_map,FEATURE_VERSION
        from app.native_fullframe import region_slices
        image=np.random.default_rng(42).integers(0,256,(83,61,3),dtype=np.uint8)
        bounds=[[0,0,.375,.5],[.5,.25,1,1]]
        model={'feature_version':FEATURE_VERSION,'feature_indices':list(range(9)),
            'feature_mean':[.1]*9,'feature_scale':[.7]*9,'coefficients':np.arange(18).reshape(9,2).tolist(),'intercept':[-.5,-1.3]}
        expected=predict_features(model,region_features(image,bounds));maps=predict_map(model,image)
        pooled=np.stack([maps[(slice(None),)+region_slices(b,image.shape[:2])].mean((1,2)) for b in bounds])
        np.testing.assert_allclose(pooled,expected,rtol=1e-12,atol=1e-12)

    def test_legacy_checkpoint_cannot_claim_shared_training(self):
        from app.native_worker_dispatch import predictor_class
        from app.native_worker_v3 import NativePredictor
        with self.assertRaises(ValueError):predictor_class({'model_path_version':'unknown'})
        with self.assertRaisesRegex(ValueError,'explicit v3'):NativePredictor(None,{},None,None)
        with self.assertRaisesRegex(ValueError,'source hashes'):NativePredictor(None,{'model_path_version':'shared-fullframe-v3','source_hashes':{}},None,None)


if __name__=='__main__':unittest.main()
