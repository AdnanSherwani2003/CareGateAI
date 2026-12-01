"""Explicit, checksum-verified download of the approved public ONNX/tokenizer files."""

import argparse
import os
import tempfile
from pathlib import Path
from urllib.request import urlopen

from caregate_agent.embeddings import MODEL_ID, REVISION, verify_model
from caregate_agent.paths import repository_root

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--download", action="store_true", required=True)
args = parser.parse_args()
root = repository_root() / ".cache/models/minilm"
root.mkdir(parents=True, exist_ok=True)
for name, remote, size in [
    ("model.onnx", "onnx/model.onnx", 90405214),
    ("tokenizer.json", "tokenizer.json", 466247),
]:
    target = root / name
    if target.is_file() and target.stat().st_size == size:
        continue
    fd, staging = tempfile.mkstemp(dir=root, prefix="download-")
    try:
        with (
            os.fdopen(fd, "wb") as stream,
            urlopen(
                f"https://huggingface.co/{MODEL_ID}/resolve/{REVISION}/{remote}",
                timeout=60,
            ) as response,
        ):
            total = 0
            while block := response.read(1048576):
                total += len(block)
                if total > size:
                    raise ValueError("Oversized model download")
                stream.write(block)
        if total != size:
            raise ValueError("Incomplete model download")
        os.replace(staging, target)
    finally:
        Path(staging).unlink(missing_ok=True)
verify_model(root)
print("Approved embedding model and tokenizer checksums verified; runtime inference is offline.")
