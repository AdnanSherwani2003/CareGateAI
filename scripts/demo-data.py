"""Explicit local operations. Restore is isolated; live reset requires a separate confirmation."""

import argparse
import hashlib
import json
import re
import subprocess
import zipfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
RESTORE = ["docker", "compose", "-f", "compose.restore.yaml"]
RESET_TABLES = [
    "recovery_messages",
    "webhook_receipts",
    "evaluation_runs",
    "voice_sessions",
    "conversation_turns",
    "operation_receipts",
    "audit_events",
    "intake_requests",
    "calls",
    "staff_sessions",
]
DUMP = (
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysqldump -uroot '
    "--single-transaction --skip-lock-tables --hex-blob --order-by-primary "
    '--skip-comments --set-gtid-purged=OFF --no-tablespaces "$MYSQL_DATABASE"'
)


def run(command: list[str], data: bytes | None = None) -> bytes:
    # Do not print command errors: SQL/client diagnostics may include data.
    result = subprocess.run(command, input=data, capture_output=True, cwd=ROOT, check=False)
    if result.returncode:
        raise RuntimeError(f"Local operation failed: {command[0]} (exit {result.returncode})")
    return result.stdout


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def canonical_dump(data: bytes) -> bytes:
    # MySQL re-emits an explicit charset on restored columns. The named collation
    # already fixes that charset. Normalize only column DDL, never INSERT/data lines.
    return re.sub(
        rb"(?m)^(  `[^`]+` [^\r\n]*?) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci",
        rb"\1 COLLATE utf8mb4_unicode_ci",
        data,
    )


def reset_sql() -> bytes:
    sql = "SET FOREIGN_KEY_CHECKS=0; START TRANSACTION; "
    # Older backups predate these tables. Preserve seeded/historical appointments and patients.
    for table, condition in [
        ("demo_repeat_requests", ""),
        ("demo_appointments", " WHERE request_id IS NOT NULL"),
    ]:
        sql += (
            "SET @demo_cleanup = IF(EXISTS(SELECT 1 FROM information_schema.tables "
            f"WHERE table_schema=DATABASE() AND table_name='{table}'), "
            f"'DELETE FROM `{table}`{condition}', 'SELECT 1'); "
            "PREPARE demo_cleanup_statement FROM @demo_cleanup; "
            "EXECUTE demo_cleanup_statement; DEALLOCATE PREPARE demo_cleanup_statement; "
        )
    sql += " ".join(f"DELETE FROM `{table}`;" for table in RESET_TABLES)
    return (sql + " COMMIT; SET FOREIGN_KEY_CHECKS=1;").encode()


def backup(destination: Path) -> dict[str, Any]:
    if destination.exists():
        raise ValueError("Refusing to overwrite an existing backup")
    # Credentials expand only inside the existing container, never in host argv/logs.
    dump = run(["docker", "compose", "exec", "-T", "mysql", "sh", "-c", DUMP])
    if not dump or b"CREATE TABLE" not in dump:
        raise ValueError("Empty/incomplete database dump")
    files = {"database.sql": dump}
    for directory in ["knowledge-base/handbooks", "knowledge-base/index"]:
        for path in sorted((ROOT / directory).rglob("*.json")):
            files[path.relative_to(ROOT).as_posix()] = path.read_bytes()
    manifest = {
        "format": "caregate-backup-0.7.0",
        "synthetic_only": True,
        "created_at": datetime.now(UTC).isoformat(),
        "source": "local-demo",
        "files": {name: sha(content) for name, content in files.items()},
    }
    destination.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(destination, "x", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, content in files.items():
            archive.writestr(name, content)
        archive.writestr("backup-manifest.json", json.dumps(manifest, indent=2) + "\n")
    return {
        "backup": str(destination.resolve()),
        "sha256": sha(destination.read_bytes()),
        "files": len(files),
    }


def read_backup(source: Path) -> tuple[dict[str, Any], dict[str, bytes]]:
    with zipfile.ZipFile(source) as archive:
        if len(archive.namelist()) != len(set(archive.namelist())):
            raise ValueError("Duplicate backup entries")
        if sum(row.file_size for row in archive.infolist()) > 100_000_000:
            raise ValueError("Backup exceeds this local demo's 100 MB limit")
        manifest = json.loads(archive.read("backup-manifest.json"))
        if (
            manifest.get("format") != "caregate-backup-0.7.0"
            or manifest.get("synthetic_only") is not True
        ):
            raise ValueError("Unsupported backup")
        if set(archive.namelist()) != set(manifest["files"]) | {"backup-manifest.json"}:
            raise ValueError("Backup inventory mismatch")
        files = {}
        for name, expected in manifest["files"].items():
            if name != "database.sql" and not (
                name.startswith(("knowledge-base/handbooks/", "knowledge-base/index/"))
                and name.endswith(".json")
                and ".." not in name
                and "\\" not in name
            ):
                raise ValueError("Unrecognized backup entry")
            data = archive.read(name)
            if sha(data) != expected:
                raise ValueError("Backup checksum mismatch")
            files[name] = data
        if "database.sql" not in files:
            raise ValueError("Missing database dump")
    return manifest, files


def restore_verify(source: Path) -> dict[str, Any]:
    manifest, files = read_backup(source)  # Verify before starting/mutating any service.
    dump = files["database.sql"]
    if any(
        token in dump.upper()
        for token in (
            b"CREATE DATABASE",
            b"USE `",
            b"OUTFILE",
            b"INFILE",
            b"CREATE USER",
            b"GRANT ",
        )
    ):
        raise ValueError("Only database-local generated dumps are supported")
    started = False

    def query(sql: str) -> list[int]:
        raw = run(
            RESTORE
            + [
                "exec",
                "-T",
                "mysql",
                "sh",
                "-c",
                'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N "$MYSQL_DATABASE"',
            ],
            sql.encode(),
        )
        return [int(value) for value in raw.split()]

    try:
        if run(RESTORE + ["ps", "--all", "--quiet"]).strip():
            raise ValueError("An isolated restore container already exists; inspect it first")
        started = True
        run(RESTORE + ["up", "-d", "--wait", "--wait-timeout", "180"])
        run(
            RESTORE
            + [
                "exec",
                "-T",
                "mysql",
                "sh",
                "-c",
                'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot "$MYSQL_DATABASE"',
            ],
            dump,
        )
        actual = run(RESTORE + ["exec", "-T", "mysql", "sh", "-c", DUMP])
        if canonical_dump(actual) != canonical_dump(dump):
            diagnostic = ROOT / "tmp/backups/restore-difference.sql"
            diagnostic.parent.mkdir(parents=True, exist_ok=True)
            diagnostic.write_bytes(actual)
            raise ValueError("Restored schema/data differ from the backup")
        registry_tables = query(
            "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() "
            "AND table_name IN ('demo_patients','demo_prescriptions','demo_appointments',"
            "'demo_repeat_requests');"
        )[0]
        inventory_sql = (
            "SELECT COUNT(*) FROM demo_patients; SELECT COUNT(*) FROM demo_prescriptions; "
            "SELECT COUNT(*) FROM demo_appointments WHERE request_id IS NULL; "
            "SELECT COUNT(*) FROM demo_appointments WHERE request_id IS NOT NULL; "
            "SELECT COUNT(*) FROM demo_repeat_requests;"
        )
        inventory = query(inventory_sql) if registry_tables == 4 else None
        counts = run(
            RESTORE
            + [
                "exec",
                "-T",
                "mysql",
                "sh",
                "-c",
                (
                    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N "$MYSQL_DATABASE" '
                    '-e "SELECT COUNT(*) FROM calls; SELECT COUNT(*) FROM audit_events; '
                    'SELECT COUNT(*) FROM recovery_messages;"'
                ),
            ]
        )
        # Exercise the same reset statements only on the disposable restored database.
        run(
            RESTORE
            + [
                "exec",
                "-T",
                "mysql",
                "sh",
                "-c",
                'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot "$MYSQL_DATABASE"',
            ],
            reset_sql(),
        )
        remaining = run(
            RESTORE
            + [
                "exec",
                "-T",
                "mysql",
                "sh",
                "-c",
                (
                    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N "$MYSQL_DATABASE" '
                    '-e "SELECT COUNT(*) FROM calls; SELECT COUNT(*) FROM staff_users;"'
                ),
            ]
        ).split()
        if len(remaining) != 2 or int(remaining[0]) != 0 or int(remaining[1]) == 0:
            raise ValueError("Isolated reset did not clear calls/preserve users")
        if inventory is not None:
            after = query(inventory_sql)
            if after[:3] != inventory[:3] or after[3:] != [0, 0]:
                raise ValueError(
                    "Isolated reset did not preserve patients/history or clear requests"
                )
        return {
            "kind": "isolated-restore-verification",
            "passed": True,
            "database": "caregate_restore_test",
            "canonical_schema_and_data_sha256": sha(canonical_dump(actual)),
            "normalization": (
                "Only redundant utf8mb4 charset on unicode_ci column DDL; all rows exact"
            ),
            "policy_files_verified": len(files) - 1,
            "calls_audit_recovery_counts": [int(n) for n in counts.split()],
            "demo_database_modified": False,
            "isolated_reset_verified": True,
            "patient_history_preserved": inventory is not None,
            "patient_registry_counts_before_reset": inventory,
            "backup_sha256": sha(source.read_bytes()),
        }
    finally:
        if started:
            run(RESTORE + ["down"])  # Only disposable tmpfs; no live demo volumes involved.


def reset_demo(
    execute: bool, confirmation: str | None, verified_backup: Path | None = None
) -> dict[str, Any]:
    """A reset is opt-in; removes only conversations, keeps users/practices/policy archives."""
    tables = RESET_TABLES
    if not execute:
        return {
            "kind": "reset-preview",
            "database": "caregate",
            "tables": tables,
            "linked_demo_records": ["demo_repeat_requests", "demo_appointments with request_id"],
            "preserves": ["demo_patients", "demo_prescriptions", "historical demo_appointments"],
            "executed": False,
        }
    if confirmation != "RESET LOCAL SYNTHETIC CAREGATE":
        raise ValueError("Explicit reset confirmation required; first create and verify a backup")
    if verified_backup is None:
        raise ValueError("A verified backup is required before manual reset")
    read_backup(verified_backup)
    proof = json.loads((ROOT / "evaluations/reports/data-restore-verify.json").read_text())
    if proof.get("passed") is not True or proof.get("backup_sha256") != sha(
        verified_backup.read_bytes()
    ):
        raise ValueError("Run restore-verify for this backup first")
    running = run(["docker", "compose", "ps", "--status", "running", "--services"]).decode().split()
    if {"api", "web"}.intersection(running):
        raise ValueError("Stop api and web before reset; end the voice worker first")
    # Root maintenance connection is deliberately separate from append-only application roles.
    run(
        [
            "docker",
            "compose",
            "exec",
            "-T",
            "mysql",
            "sh",
            "-c",
            (
                'test "$MYSQL_DATABASE" = caregate && '
                'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot "$MYSQL_DATABASE"'
            ),
        ],
        reset_sql(),
    )
    return {"kind": "manual-reset", "executed": True, "tables": tables}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--synthetic-only", action="store_true", required=True)
    sub = parser.add_subparsers(dest="operation", required=True)
    sub.add_parser("backup").add_argument("--output", type=Path, required=True)
    sub.add_parser("restore-verify").add_argument("--backup", type=Path, required=True)
    reset = sub.add_parser("reset")
    reset.add_argument("--execute", action="store_true")
    reset.add_argument("--confirm")
    reset.add_argument("--verified-backup", type=Path)
    args = parser.parse_args()
    if args.operation == "backup":
        result = backup(args.output)
    elif args.operation == "restore-verify":
        result = restore_verify(args.backup)
    else:
        result = reset_demo(args.execute, args.confirm, args.verified_backup)
    output = ROOT / f"evaluations/reports/data-{args.operation}.json"
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result))


if __name__ == "__main__":
    main()
