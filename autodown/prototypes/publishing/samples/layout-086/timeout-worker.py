"""Use the real worker, but deliberately block its second layout request."""
import importlib.util
from pathlib import Path
import sys
from time import sleep

sys.dont_write_bytecode = True
program = Path(__file__).resolve().parents[2] / "host" / "preview-layout.py"
spec = importlib.util.spec_from_file_location("preview_layout", program)
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class BlockOnce(worker.Layout):
    def compile(self, request):
        if request["revision"] == 2:
            sleep(60)
        return super().compile(request)


worker.Layout = BlockOnce
worker.main()
