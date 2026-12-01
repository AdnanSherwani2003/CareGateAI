import json
import runpy
import zipfile
from pathlib import Path

import pytest

from caregate_agent.paths import repository_root

OPERATIONS = runpy.run_path(str(repository_root() / "scripts/demo-data.py"))


def test_restore_normalizes_only_redundant_column_ddl_not_row_data() -> None:
    canonical = OPERATIONS["canonical_dump"]
    old = b"  `id` varchar(36) COLLATE utf8mb4_unicode_ci NOT NULL,\n"
    new = b"  `id` varchar(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,\n"
    assert canonical(old) == canonical(new)
    assert canonical(new.replace(b"unicode_ci", b"bin")) != canonical(old)
    row = b"INSERT INTO `t` VALUES ('CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');\n"
    assert canonical(row) == row
    assert canonical(row + old) != canonical(row.replace(b"VALUES", b"OTHER") + new)


def test_corrupted_backup_rejected_before_mysql_runs(tmp_path: Path) -> None:
    path = tmp_path / "bad.zip"
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr("database.sql", "CREATE TABLE bad (id INT);")
        archive.writestr(
            "backup-manifest.json",
            json.dumps(
                {
                    "format": "caregate-backup-0.7.0",
                    "synthetic_only": True,
                    "files": {"database.sql": "0" * 64},
                }
            ),
        )
    with pytest.raises(ValueError, match="checksum"):
        OPERATIONS["restore_verify"](path)


def test_reset_is_preview_by_default_and_requires_separate_confirm_and_backup() -> None:
    reset = OPERATIONS["reset_demo"]
    assert reset(False, None)["executed"] is False
    with pytest.raises(ValueError, match="confirmation"):
        reset(True, None)
    with pytest.raises(ValueError, match="backup"):
        reset(True, "RESET LOCAL SYNTHETIC CAREGATE")
