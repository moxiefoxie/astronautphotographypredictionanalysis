"""Choose the immutable legacy or shared-path worker from the release contract."""
import argparse
import fcntl
import logging
import threading
import time
from .native_runtime import resources
from .native_worker import NativePredictor as LegacyPredictor, run_one


def predictor_class(contract):
    version = contract.get('model_path_version', 'fullframe-v2')
    if version == 'fullframe-v2':
        return LegacyPredictor
    if version == 'shared-fullframe-v3':
        from .native_worker_v3 import NativePredictor
        return NativePredictor
    raise ValueError('Unsupported model path version')


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--once',action='store_true')
    args=parser.parse_args();logging.basicConfig(level=logging.INFO)
    source,contract,candidates,ready,cache=resources()
    cls=predictor_class(contract)
    with (cache.path.parent/'worker.lock').open('a') as lock, (source.parent/'high_density_20261109/results/requested_runs_gpu.lock').open('a') as gpu:
        fcntl.flock(lock,fcntl.LOCK_EX | fcntl.LOCK_NB)
        logging.info('Waiting for the shared GPU lock');fcntl.flock(gpu,fcntl.LOCK_EX)
        predictor=cls(source,contract,candidates,ready);cache.recover()
        stopped=threading.Event()
        def heartbeat():
            while not stopped.wait(5):cache.heartbeat()
        cache.heartbeat();thread=threading.Thread(target=heartbeat,daemon=True);thread.start()
        try:
            while True:
                completed=run_one(cache,predictor)
                if args.once:break
                if not completed:time.sleep(1)
        finally:
            stopped.set();thread.join(timeout=6)
            with cache.connection() as db:db.execute('DELETE FROM worker WHERE namespace=?',(cache.namespace,))


if __name__=='__main__':main()
