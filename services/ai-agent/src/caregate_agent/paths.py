"""Repository asset locations, independent of the caller's working directory."""

from pathlib import Path


def repository_root() -> Path:
    root = Path(__file__).resolve().parents[4]
    if not (root / "pnpm-workspace.yaml").is_file():
        raise RuntimeError("Run the agent from its CareGate repository checkout")
    return root
