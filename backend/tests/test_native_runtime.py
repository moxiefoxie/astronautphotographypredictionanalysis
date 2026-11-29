import hashlib
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from app import native_runtime


class NativeRuntimeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.project = self.root / 'dashboard'
        self.source = self.root / 'expanded'
        (self.project / 'runtime').mkdir(parents=True)
        (self.source / 'receipts').mkdir(parents=True)
        (self.project / 'runtime/native-source.json').write_text(json.dumps({'source':str(self.source)}))
        candidates = json.dumps([{'image_id':'ISS001-E-1'}]).encode()
        (self.source / 'candidates.json').write_bytes(candidates)
        self.receipt = self.source / 'receipts/ISS001-E-1.json'
        self.receipt.write_text(json.dumps({'image_id':'ISS001-E-1','status':'ready','checks':{'native_input':True}}))
        manifest = json.dumps({'ISS001-E-1':hashlib.sha256(self.receipt.read_bytes()).hexdigest()}).encode()
        (self.source / 'ready_receipt_hashes.json').write_bytes(manifest)
        self.contract = {'checkpoint_path':'expanded/model.pt','candidates_sha256':hashlib.sha256(candidates).hexdigest(),
            'source_hashes':{'expanded/model.pt':'new-checkpoint'},'receipt_manifest_sha256':hashlib.sha256(manifest).hexdigest()}
        self.write_contract()
        self.project_patch = patch.object(native_runtime,'PROJECT',self.project)
        self.environment_patch = patch.dict(os.environ,{},clear=True)
        self.project_patch.start();self.environment_patch.start()
        native_runtime.resources.cache_clear()

    def write_contract(self):
        (self.source / 'contract.json').write_text(json.dumps(self.contract))

    def tearDown(self):
        native_runtime.resources.cache_clear()
        self.environment_patch.stop();self.project_patch.stop();self.temp.cleanup()

    def test_active_source_and_checkpoint_control_namespace(self):
        source,contract,_,ready,cache=native_runtime.resources()
        self.assertEqual(source,self.source.resolve())
        self.assertEqual(set(ready),{'ISS001-E-1'})
        previous=cache.namespace
        self.contract['source_hashes']['expanded/model.pt']='next-checkpoint';self.write_contract()
        native_runtime.resources.cache_clear()
        self.assertNotEqual(native_runtime.resources()[-1].namespace,previous)

    def test_changed_receipt_and_missing_input_fail_closed(self):
        self.receipt.write_text(json.dumps({'image_id':'ISS001-E-1','status':'ready','checks':{'native_input':True},'width':42}))
        with self.assertRaisesRegex(RuntimeError,'receipt changed'):native_runtime.resources()
        self.receipt.unlink()
        with self.assertRaisesRegex(RuntimeError,'inputs differ'):native_runtime.resources()

    def test_changed_candidates_fail_closed(self):
        (self.source / 'candidates.json').write_text('[]')
        with self.assertRaisesRegex(RuntimeError,'candidate manifest changed'):native_runtime.resources()

    def test_shared_path_has_separate_namespace_and_source_guards(self):
        previous=native_runtime.resources()[-1].namespace
        self.contract['model_path_version']='shared-fullframe-v3'
        for name in ['native_fullframe.py','native_worker_v3.py']:
            self.contract['source_hashes']['astronaut-dashboard/backend/app/'+name]=hashlib.sha256(Path(native_runtime.__file__).with_name(name).read_bytes()).hexdigest()
        self.write_contract();native_runtime.resources.cache_clear()
        self.assertNotEqual(native_runtime.resources()[-1].namespace,previous)
        self.contract['source_hashes']['astronaut-dashboard/backend/app/native_fullframe.py']='changed'
        self.write_contract();native_runtime.resources.cache_clear()
        with self.assertRaisesRegex(RuntimeError,'path source changed'):native_runtime.resources()

if __name__=='__main__':unittest.main()
