#!/usr/bin/env python3
"""Build one bounded, urgent-first watcher claim/wake plan.

Input is a JSON array of pending feedback/new-app rows. Output is a single JSON
plan whose rows, wake items, and typed claim ids are derived from the same
selection, so the watcher cannot claim anything it did not send to the worker.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import sys
from typing import Any

MAX_CANDIDATES = 10
URGENT_PREFIX = re.compile(r"^\s*urgent\b", re.IGNORECASE)


def is_urgent(row: dict[str, Any]) -> bool:
    text = row.get("text")
    return isinstance(text, str) and URGENT_PREFIX.match(text) is not None


def _created_at(row: dict[str, Any]) -> int:
    value = row.get("created_at")
    try:
        return int(value)
    except (TypeError, ValueError):
        pass
    value = row.get("at_utc")
    if isinstance(value, str) and value:
        try:
            parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=dt.timezone.utc)
            return int(parsed.timestamp() * 1000)
        except ValueError:
            pass
    return 0


def fifo_key(row: dict[str, Any]) -> tuple[int, int, str]:
    try:
        row_id = int(row.get("id") or 0)
    except (TypeError, ValueError):
        row_id = 0
    return (_created_at(row), row_id, str(row.get("kind") or "feedback"))


def build_plan(rows: list[dict[str, Any]], app: str) -> dict[str, Any]:
    valid = [
        row
        for row in rows
        if isinstance(row, dict)
        and row.get("id") is not None
        and (row.get("kind") or "feedback") in ("feedback", "new_app")
    ]
    urgent = [row for row in valid if is_urgent(row)]
    pool = urgent if urgent else valid
    selected = sorted(pool, key=fifo_key)[:MAX_CANDIDATES]
    items = [
        {"id": row["id"], "kind": row.get("kind") or "feedback"}
        for row in selected
    ]
    feedback_ids = ",".join(
        str(item["id"]) for item in items if item["kind"] == "feedback"
    )
    new_app_ids = ",".join(
        str(item["id"]) for item in items if item["kind"] == "new_app"
    )
    return {
        "rows": selected,
        "items": items,
        "payload": {"app": app, "items": items},
        "feedback_ids": feedback_ids,
        "new_app_ids": new_app_ids,
        "count": len(items),
        "has_new_app": any(item["kind"] == "new_app" for item in items),
        "urgent": bool(selected) and all(is_urgent(row) for row in selected),
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--app", required=True)
    args = parser.parse_args()
    rows = json.load(sys.stdin)
    if not isinstance(rows, list):
        raise ValueError("candidate input must be a JSON array")
    print(
        json.dumps(
            build_plan(rows, args.app),
            separators=(",", ":"),
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
