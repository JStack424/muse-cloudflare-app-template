#!/usr/bin/env python3
from __future__ import annotations

import importlib.util
import json
import pathlib
import sqlite3
import subprocess
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
SELECTOR = ROOT / "scripts" / "feedback-candidate-selector.py"
TEMPLATE = ROOT / "templates" / "feedback-watcher.template.sh"

spec = importlib.util.spec_from_file_location("feedback_candidate_selector", SELECTOR)
assert spec and spec.loader
selector = importlib.util.module_from_spec(spec)
spec.loader.exec_module(selector)


def row(row_id: int, text: str, created_at: int, kind: str = "feedback") -> dict:
    return {
        "id": row_id,
        "text": text,
        "created_at": created_at,
        "kind": kind,
    }


class CandidateSelectorTests(unittest.TestCase):
    def test_no_urgent_selects_only_oldest_ten_fifo(self) -> None:
        rows = [row(i, f"normal {i}", 1000 + i) for i in range(15, 0, -1)]
        plan = selector.build_plan(rows, "fixture")
        self.assertEqual([item["id"] for item in plan["items"]], list(range(1, 11)))
        self.assertFalse(plan["urgent"])
        self.assertEqual(plan["count"], 10)

    def test_fewer_than_ten_urgent_does_not_fill_with_normal(self) -> None:
        rows = [row(i, f"normal {i}", i) for i in range(1, 30)]
        rows += [row(101, "urgent: first", 101), row(102, "URGENT second", 102)]
        plan = selector.build_plan(rows, "fixture")
        self.assertEqual([item["id"] for item in plan["items"]], [101, 102])
        self.assertTrue(plan["urgent"])

    def test_more_than_ten_urgent_is_bounded_and_fifo(self) -> None:
        rows = [row(i, f"urgent #{i}", 2000 + i) for i in range(25, 0, -1)]
        plan = selector.build_plan(rows, "fixture")
        self.assertEqual([item["id"] for item in plan["items"]], list(range(1, 11)))
        self.assertEqual(plan["count"], 10)

    def test_prefix_is_case_insensitive_and_accepts_whitespace_and_punctuation(self) -> None:
        matches = [
            "urgent",
            " URGENT: fix this",
            "\tUrGeNt! fix this",
            "\nurgent — fix this",
            "\u00a0urgent? fix this",
            "urgent.fix this",
        ]
        misses = [
            "urgently fix this",
            "urgent2 fix this",
            "urgent_fix_this",
            "please urgent fix this",
            "not urgent",
        ]
        self.assertTrue(all(selector.is_urgent(row(i, text, i)) for i, text in enumerate(matches, 1)))
        self.assertTrue(all(not selector.is_urgent(row(i, text, i)) for i, text in enumerate(misses, 20)))

    def test_fifo_ties_are_deterministic_across_typed_lanes(self) -> None:
        rows = [
            row(9, "urgent third", 1000, "new_app"),
            row(3, "urgent first", 1000, "feedback"),
            row(4, "urgent second", 1000, "new_app"),
        ]
        plan = selector.build_plan(rows, "fixture")
        self.assertEqual(
            plan["items"],
            [
                {"id": 3, "kind": "feedback"},
                {"id": 4, "kind": "new_app"},
                {"id": 9, "kind": "new_app"},
            ],
        )

    def test_sql_snapshot_prioritizes_urgent_across_both_lanes(self) -> None:
        db = sqlite3.connect(":memory:")
        for table in ("feedback", "new_app"):
            db.execute(f"CREATE TABLE {table} (id INTEGER, text TEXT, created_at INTEGER, status TEXT)")
        db.executemany(
            "INSERT INTO feedback VALUES (?,?,?,?)",
            [
                (1, "normal oldest", 1, ""),
                (2, "  URGENT: yes", 20, ""),
                (3, "urgently no", 3, ""),
                (4, "urgent2 no", 4, ""),
                (5, "urgent_yes no", 5, ""),
                (6, "urgent but started", 6, "seen"),
            ],
        )
        db.executemany(
            "INSERT INTO new_app VALUES (?,?,?,?)",
            [
                (7, "\turgent! yes", 10, None),
                (8, "normal new app", 2, ""),
                (9, "\u2003urgent? yes", 15, ""),
            ],
        )
        ws = (
            "char(9)||char(10)||char(11)||char(12)||char(13)||char(32)||char(133)||char(160)||"
            "char(5760)||char(8192)||char(8193)||char(8194)||char(8195)||char(8196)||char(8197)||"
            "char(8198)||char(8199)||char(8200)||char(8201)||char(8202)||char(8232)||char(8233)||"
            "char(8239)||char(8287)||char(12288)"
        )
        pending = (
            "SELECT id,text,'feedback' kind,created_at FROM feedback WHERE status IS NULL OR status='' "
            "UNION ALL SELECT id,text,'new_app' kind,created_at FROM new_app WHERE status IS NULL OR status=''"
        )
        expr = f"lower(ltrim(text, {ws}))"
        sql = (
            f"WITH pending AS ({pending}), tagged AS (SELECT *, CASE WHEN {expr} LIKE 'urgent%' "
            f"AND (length(ltrim(text, {ws}))=6 OR substr({expr},7,1) NOT GLOB '[a-z0-9_]') "
            "THEN 1 ELSE 0 END AS is_urgent FROM pending), "
            "mode AS (SELECT COALESCE(MAX(is_urgent),0) AS urgent_only FROM tagged) "
            "SELECT id,kind FROM tagged WHERE is_urgent=(SELECT urgent_only FROM mode) "
            "ORDER BY created_at,id,kind LIMIT 10"
        )
        self.assertEqual(
            db.execute(sql).fetchall(),
            [(7, "new_app"), (9, "new_app"), (2, "feedback")],
        )
        db.execute("DELETE FROM feedback WHERE lower(text) LIKE '%urgent%'")
        db.execute("DELETE FROM new_app WHERE lower(text) LIKE '%urgent%'")
        self.assertEqual(db.execute(sql).fetchall(), [(1, "feedback"), (8, "new_app")])

    def test_cli_plan_keeps_claim_and_wake_ids_identical(self) -> None:
        rows = [
            row(7, "urgent feedback", 1, "feedback"),
            row(8, "URGENT new app", 2, "new_app"),
        ]
        result = subprocess.run(
            [sys.executable, str(SELECTOR), "--app", "fixture"],
            input=json.dumps(rows),
            text=True,
            capture_output=True,
            check=True,
        )
        plan = json.loads(result.stdout)
        wake = [(item["kind"], str(item["id"])) for item in plan["payload"]["items"]]
        claims = [("feedback", value) for value in plan["feedback_ids"].split(",") if value]
        claims += [("new_app", value) for value in plan["new_app_ids"].split(",") if value]
        self.assertCountEqual(wake, claims)
        self.assertLessEqual(plan["count"], 10)

    def test_template_reuses_one_bounded_feedback_window_for_plan_and_wake(self) -> None:
        text = TEMPLATE.read_text()
        self.assertIn('chosen=(urgent if urgent else rows)[:10]', text)
        self.assertIn('CANDIDATE_IDS="$(ROWS="$CANDIDATES"', text)
        self.assertIn('./scripts/feedback-plan.sh acquire "$CANDIDATE_IDS"', text)
        self.assertIn('wake_plan "$MODE" "$ACQUIRED" "$CANDIDATES"', text)
        self.assertLess(text.index('if [[ -n "$NEW_APP_ID" ]]'), text.index('CANDIDATES="$(OUT_FB='))


if __name__ == "__main__":
    unittest.main()
