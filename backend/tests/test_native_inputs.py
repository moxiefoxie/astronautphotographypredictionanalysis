from pathlib import Path
from types import SimpleNamespace
import tempfile
import unittest
from unittest.mock import Mock, patch
from app.native_inputs import download_original


class NativeInputTests(unittest.TestCase):
    def test_only_approved_nasa_originals_are_fetched(self):
        request=Mock()
        with patch.dict('sys.modules',{'requests':SimpleNamespace(get=request)}):
            for url in ['http://eol.jsc.nasa.gov/DatabaseImages/ESC/large/x.jpg',
                        'https://example.com/DatabaseImages/ESC/large/x.jpg',
                        'https://eol.jsc.nasa.gov/private/x.jpg']:
                with self.assertRaisesRegex(ValueError,'Unapproved'):download_original(url,'unused')
        request.assert_not_called()

    def test_redirects_fail_closed_and_download_is_bounded(self):
        url='https://eol.jsc.nasa.gov/DatabaseImages/ESC/large/ISS001/x.jpg'
        response=Mock();response.__enter__=Mock(return_value=response);response.__exit__=Mock(return_value=False)
        get=Mock(return_value=response)
        with tempfile.TemporaryDirectory() as directory,patch.dict('sys.modules',{'requests':SimpleNamespace(get=get)}):
            response.status_code=302
            with self.assertRaisesRegex(ValueError,'unavailable'):download_original(url,Path(directory)/'photo.jpg')
            self.assertFalse(get.call_args.kwargs['allow_redirects'])
            response.status_code=200
            class Oversize:
                def __len__(self):return 40*1024**2+1
            response.iter_content.return_value=[Oversize()]
            with self.assertRaisesRegex(ValueError,'40 MiB'):download_original(url,Path(directory)/'photo.jpg')
            response.iter_content.return_value=[b'photo-bytes']
            download_original(url,Path(directory)/'photo.jpg')
            self.assertEqual((Path(directory)/'photo.jpg').read_bytes(),b'photo-bytes')

if __name__=='__main__':unittest.main()
