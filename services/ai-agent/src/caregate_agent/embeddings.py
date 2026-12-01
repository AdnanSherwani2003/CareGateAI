"""Pinned local ONNX encoder. No remote code, runtime downloads or query logging."""

import hashlib
from pathlib import Path

import numpy as np
from numpy.typing import NDArray

MODEL_ID = "sentence-transformers/all-MiniLM-L6-v2"
REVISION = "1110a243fdf4706b3f48f1d95db1a4f5529b4d41"
MODEL_SHA256 = "6fd5d72fe4589f189f8ebc006442dbb529bb7ce38f8082112682524616046452"
TOKENIZER_BLOB = "cb202bfe2e3c98645018a6d12f182a434c9d3e02"


def verify_model(root: Path) -> None:
    model = root / "model.onnx"
    if (
        model.stat().st_size != 90405214
        or hashlib.sha256(model.read_bytes()).hexdigest() != MODEL_SHA256
    ):
        raise ValueError("Embedding model checksum mismatch")
    data = (root / "tokenizer.json").read_bytes()
    if (
        len(data) != 466247
        or hashlib.sha1(f"blob {len(data)}\0".encode() + data).hexdigest() != TOKENIZER_BLOB
    ):
        raise ValueError("Embedding tokenizer checksum mismatch")


class MiniLMEncoder:
    model_id = f"{MODEL_ID}@{REVISION}"

    def __init__(self, root: Path) -> None:
        # Optional dependencies are imported only after explicit model setup/selection.
        import onnxruntime as ort
        from tokenizers import Tokenizer

        verify_model(root)
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        options.inter_op_num_threads = 1
        self.session = ort.InferenceSession(
            str(root / "model.onnx"), sess_options=options, providers=["CPUExecutionProvider"]
        )
        self.tokenizer = Tokenizer.from_file(str(root / "tokenizer.json"))
        self.tokenizer.enable_truncation(max_length=256)
        self.tokenizer.enable_padding()

    def encode(self, texts: list[str]) -> NDArray[np.float64]:
        if not texts or len(texts) > 100 or any(not t or len(t) > 3000 for t in texts):
            raise ValueError("Invalid embedding batch")
        rows = self.tokenizer.encode_batch(texts)
        mask = np.asarray([r.attention_mask for r in rows], dtype=np.int64)
        candidates = {
            "input_ids": np.asarray([r.ids for r in rows], dtype=np.int64),
            "attention_mask": mask,
            "token_type_ids": np.asarray([r.type_ids for r in rows], dtype=np.int64),
        }
        output = self.session.run(
            None, {i.name: candidates[i.name] for i in self.session.get_inputs()}
        )[0]
        hidden = np.asarray(output, dtype=np.float64)
        if hidden.shape != (len(texts), mask.shape[1], 384) or not np.isfinite(hidden).all():
            raise ValueError("Invalid embedding output")
        vectors = (hidden * mask[:, :, None]).sum(axis=1) / np.maximum(mask.sum(axis=1)[:, None], 1)
        norms = np.linalg.norm(vectors, axis=1, keepdims=True)
        if np.any(norms <= 0):
            raise ValueError("Empty embedding")
        return np.asarray(vectors / norms, dtype=np.float64)
