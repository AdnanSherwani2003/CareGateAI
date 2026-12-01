"""Create a source-only portfolio archive with checksums, without local data or credentials."""

import argparse
import hashlib
import json
import os
import re
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SKIP = {
    "node_modules",
    ".venv",
    ".next",
    "dist",
    "generated",
    "__pycache__",
    ".cache",
    ".mypy_cache",
    ".pytest_cache",
    ".ruff_cache",
    "reports",
    "test-results",
    "coverage",
}
ROOT_FILES = {
    ".env.example",
    ".gitignore",
    ".dockerignore",
    ".editorconfig",
    ".node-version",
    ".python-version",
    ".prettierrc.json",
    ".prettierignore",
    "README.md",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "compose.yaml",
    "compose.test.yaml",
    "compose.restore.yaml",
    "tsconfig.base.json",
    "eslint.config.mjs",
    "playwright.config.ts",
    "ruff.toml",
}
DIRECTORIES = [
    "apps",
    "packages",
    "services",
    "scripts",
    "docs",
    "evaluations/fixtures",
    "knowledge-base",
    "infrastructure",
    ".github",
]


def source_files() -> list[Path]:
    selected = [ROOT / name for name in ROOT_FILES if (ROOT / name).is_file()]
    for name in DIRECTORIES:
        for directory, children, names in os.walk(ROOT / name, followlinks=False):
            children[:] = [
                child
                for child in children
                if child not in SKIP and not (Path(directory) / child).is_symlink()
            ]
            for filename in names:
                path = Path(directory) / filename
                if (
                    path.is_file()
                    and not path.is_symlink()
                    and not path.name.startswith(".env")
                    and path.name != "next-env.d.ts"
                    and not path.name.endswith((".pyc", ".tsbuildinfo", ".wav", ".mp3", ".zip"))
                ):
                    selected.append(path)
    return sorted(set(selected))


def scan(files: list[Path]) -> dict[str, object]:
    # Compare configured non-public provider secrets privately. Never report their values.
    secrets = []
    env = ROOT / ".env"
    if env.exists():
        for line in env.read_text(encoding="utf-8").splitlines():
            if "=" not in line or line.lstrip().startswith("#"):
                continue
            key, value = line.split("=", 1)
            value = value.strip().strip("\"'")
            if (
                key.strip() in {"DEEPGRAM_API_KEY", "OPENAI_API_KEY", "CAREGATE_LLM_API_KEY"}
                and len(value) >= 16
            ):
                secrets.append(value.encode())
    private_key = re.compile(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----")
    findings = []
    for path in files:
        data = path.read_bytes()
        if any(secret in data for secret in secrets) or private_key.search(data):
            findings.append(path.relative_to(ROOT).as_posix())
    return {
        "kind": "release-secret-check",
        "files_checked": len(files),
        "findings": findings,
        "scope": (
            "Source allowlist; configured provider-secret equality and private-key markers. "
            "Not exhaustive secret detection."
        ),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check-only", action="store_true")
    args = parser.parse_args()
    files = source_files()
    # Also inspect actual browser build output when present, but never include it in source ZIP.
    bundles = list((ROOT / "apps/web/.next/static").rglob("*.js"))
    report = scan(files + bundles)
    reports = ROOT / "evaluations/reports"
    reports.mkdir(parents=True, exist_ok=True)
    (reports / "secret-check.json").write_text(json.dumps(report, indent=2) + "\n")
    if report["findings"]:
        raise SystemExit("Secret scan failed; see paths in local report")
    if args.check_only:
        print(json.dumps(report))
        return
    manifest = {
        "release": "0.7.0-rc.1",
        "synthetic_only": True,
        "git_tag": None,
        "files": {
            p.relative_to(ROOT).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in files
        },
    }
    output = ROOT / "tmp/release/caregate-0.7.0-rc.1-source.zip"
    output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for path in files:
            archive.write(path, path.relative_to(ROOT).as_posix())
        archive.writestr("release-manifest.json", json.dumps(manifest, indent=2) + "\n")
    with zipfile.ZipFile(output) as archive:
        if archive.testzip():
            raise ValueError("Archive integrity failed")
        for name, expected in manifest["files"].items():
            if hashlib.sha256(archive.read(name)).hexdigest() != expected:
                raise ValueError("Source archive hash mismatch")
    checksum = hashlib.sha256(output.read_bytes()).hexdigest()
    output.with_suffix(".zip.sha256").write_text(checksum + "  " + output.name + "\n")
    print(
        json.dumps(
            {"archive": str(output), "sha256": checksum, "files": len(files), "verified": True}
        )
    )


if __name__ == "__main__":
    main()
