"""One-way export from a standalone backup of an original Atlas owner tracker."""
import json
import os
from pathlib import Path
import re
import sqlite3
import sys
import uuid


def pick(row, fields):
    return {k: row[k] for k in fields.split()}


def project(row):
    # Rebuild nested values explicitly. Never copy instructions, links, images,
    # worker output, proposals, source registrations or review evidence.
    result = pick(row, "id name description goal due priority status version")
    c = row.get("coordination")
    if c is not None:
        if c.get("visibility") != "owner":
            raise ValueError()
        result["coordination"] = pick(c, "visibility focus lifecycle tracked")
    result["milestones"] = [
        {**pick(m, "id title weight"), "criteria": m.get("criteria", "")}
        for m in row["milestones"]
    ]
    result["tasks"] = [
        pick(t, "id title criteria state due priority dependencies milestone completedAt weight gate")
        for t in row["tasks"]
    ]
    return result


def export(source, workspace, target):
    src = Path(source)
    company = re.search(r"(?:^|\.)([0-9a-fA-F-]{36})\.projects\.sqlite$", src.name)
    if not company or str(uuid.UUID(workspace)) != workspace:
        raise ValueError()
    if not src.is_file() or src.is_symlink() or src.stat().st_size > 512_000_000:
        raise ValueError()
    # An immutable connection does no recovery. Refuse a live database or an
    # incomplete copy. Use an owner-made SQLite snapshot, never the active file.
    if any(Path(source + suffix).exists() for suffix in ["-wal", "-shm", "-journal"]):
        raise ValueError()
    db = sqlite3.connect(src.resolve().as_uri() + "?mode=ro&immutable=1", uri=True)
    records = []
    try:
        db.execute("PRAGMA trusted_schema=OFF")
        db.execute("PRAGMA query_only=ON")
        db.execute("PRAGMA temp_store=MEMORY")
        if db.execute("SELECT type FROM sqlite_master WHERE name='projects'").fetchall() != [("table",)]:
            raise ValueError()
        size = db.execute("SELECT count(*),sum(length(cast(data as blob))) FROM projects").fetchone()
        if not 0 < size[0] <= 500 or size[1] > 64_000_000:
            raise ValueError()
        for key, data in db.execute("SELECT id,data FROM projects ORDER BY rowid"):
            p = project(json.loads(data))
            if key != p["id"]:
                raise ValueError()
            records.append(p)
    finally:
        db.close()
    payload = json.dumps({
        "format": "atlas-projects/1", "company": str(uuid.UUID(company[1])),
        "workspace": workspace, "records": records,
    }, ensure_ascii=False, allow_nan=False).encode()
    if not 0 < len(payload) <= 8_000_000:
        raise ValueError()
    fd = os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    with os.fdopen(fd, "wb") as file:
        file.write(payload)
    print("Private project review file created. Projects:", len(records))


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit("Usage: python3 atlas-projects.py BACKUP.COMPANY-ID.projects.sqlite WORKSPACE-ID OUTPUT.json")
    try:
        export(*sys.argv[1:])
    except Exception:
        sys.exit("Export failed. Check the original company filename, standalone backup, workspace ID, size and unused output path.")
