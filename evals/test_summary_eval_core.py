from __future__ import annotations

import unittest

from evals.summary_eval_core import (
    aggregate_results,
    build_judge_prompt,
    deterministic_checks,
    evaluate_thresholds,
    parse_judge_response,
    validate_dataset,
)
from evals.run_summary_eval import prompt_fingerprint, select_generation_runs


VALID_OUTPUT = {
    "title": "A useful paper",
    "authors": ["A. Researcher"],
    "abstract": "Abstract.",
    "overview": "This paper proposes a method.",
    "overview_easy": "This paper shows a simpler method.",
    "overview_caveman": "New method. Works fast.",
    "main_contributions": "A concrete contribution.",
    "main_contributions_easy": "A simple contribution.",
    "main_contributions_caveman": "Made thing better.",
    "prior_work_delta": "It differs from prior work by scaling better.",
    "prior_work_delta_easy": "It is faster than older work.",
    "prior_work_delta_caveman": "Old slow. New fast.",
    "project_ideas": ["Build a small benchmark."],
}


class SummaryEvalCoreTests(unittest.TestCase):
    def test_deterministic_checks_pass_for_valid_output(self) -> None:
        result = deterministic_checks(VALID_OUTPUT)

        self.assertTrue(result.passed)
        self.assertTrue(result.checks["required_fields_present"])
        self.assertTrue(result.checks["project_ideas_count_valid"])

    def test_deterministic_checks_fail_for_missing_variant(self) -> None:
        output = {**VALID_OUTPUT, "overview_easy": ""}
        result = deterministic_checks(output)

        self.assertFalse(result.passed)
        self.assertFalse(result.checks["easy_overview_present"])

    def test_parse_judge_response_accepts_fenced_json(self) -> None:
        parsed = parse_judge_response(
            """```json
            {
              "scores": {
                "faithfulness": 5,
                "overview_quality": 4,
                "contribution_quality": 4,
                "prior_work_delta_quality": 3,
                "project_idea_usefulness": 4,
                "overall_quality": 4
              },
              "rationales": {"overall_quality": "Useful and grounded."},
              "flags": {
                "hallucination_risk": false,
                "too_generic": false,
                "missing_core_contribution": true
              }
            }
            ```"""
        )

        self.assertEqual(parsed["scores"]["faithfulness"], 5.0)
        self.assertTrue(parsed["flags"]["missing_core_contribution"])

    def test_parse_judge_response_rejects_invalid_score(self) -> None:
        with self.assertRaisesRegex(ValueError, "faithfulness"):
            parse_judge_response(
                """
                {
                  "scores": {
                    "faithfulness": 6,
                    "overview_quality": 4,
                    "contribution_quality": 4,
                    "prior_work_delta_quality": 3,
                    "project_idea_usefulness": 4,
                    "overall_quality": 4
                  }
                }
                """
            )

    def test_aggregate_results_counts_failures_and_averages_scores(self) -> None:
        metrics = aggregate_results(
            [
                {
                    "eval_status": "completed",
                    "deterministic_passed": True,
                    "scores": {
                        "faithfulness": 5,
                        "overview_quality": 4,
                        "contribution_quality": 4,
                        "prior_work_delta_quality": 3,
                        "project_idea_usefulness": 4,
                        "overall_quality": 4,
                    },
                    "flags": {
                        "hallucination_risk": False,
                        "too_generic": True,
                        "missing_core_contribution": False,
                    },
                },
                {"eval_status": "failed", "error": "bad judge json"},
            ]
        )

        self.assertEqual(metrics["papers_total"], 2.0)
        self.assertEqual(metrics["papers_evaluated"], 1.0)
        self.assertEqual(metrics["papers_failed"], 1.0)
        self.assertEqual(metrics["avg_faithfulness"], 5)
        self.assertEqual(metrics["flag_rate_too_generic"], 1.0)

    def test_select_generation_runs_keeps_all_runs_by_default(self) -> None:
        rows = [
            {"id": "run-3", "paper_id": "paper-a"},
            {"id": "run-2", "paper_id": "paper-b"},
            {"id": "run-1", "paper_id": "paper-a"},
        ]

        selected = select_generation_runs(rows, limit=20)

        self.assertEqual([row["id"] for row in selected], ["run-3", "run-2", "run-1"])

    def test_select_generation_runs_can_dedupe_latest_per_paper(self) -> None:
        rows = [
            {"id": "run-3", "paper_id": "paper-a"},
            {"id": "run-2", "paper_id": "paper-b"},
            {"id": "run-1", "paper_id": "paper-a"},
        ]

        selected = select_generation_runs(rows, limit=20, latest_per_paper=True)

        self.assertEqual([row["id"] for row in selected], ["run-3", "run-2"])

    def test_thresholds_report_actionable_regressions(self) -> None:
        result = evaluate_thresholds(
            {
                "papers_evaluated": 5.0,
                "avg_faithfulness": 3.8,
                "papers_failed": 1.0,
            },
            {
                "minimums": {
                    "papers_evaluated": 5.0,
                    "avg_faithfulness": 4.0,
                },
                "maximums": {"papers_failed": 0.0},
            },
        )

        self.assertFalse(result.passed)
        self.assertEqual(len(result.violations), 2)
        self.assertIn("avg_faithfulness", result.violations[0])
        self.assertIn("papers_failed", result.violations[1])

    def test_fixed_dataset_rejects_ratings_as_quality_labels(self) -> None:
        papers = [
            {
                "arxiv_id": f"2401.{index:05d}",
                "title": f"Paper {index}",
                "tags": ["representative"],
            }
            for index in range(1, 6)
        ]
        papers[0]["rating"] = "interested"

        with self.assertRaisesRegex(ValueError, "forbidden rating"):
            validate_dataset({"papers": papers})

    def test_judge_prompt_declares_rating_as_context_only(self) -> None:
        prompt = build_judge_prompt(
            {
                "prompt_version": "summary-v1",
                "model": "gemini-2.5-flash",
                "output": VALID_OUTPUT,
            }
        )

        self.assertIn("interest context, not a quality label", prompt)
        self.assertNotIn("interested", prompt)

    def test_prompt_fingerprint_is_stable(self) -> None:
        self.assertEqual(prompt_fingerprint("same"), prompt_fingerprint("same"))
        self.assertNotEqual(prompt_fingerprint("same"), prompt_fingerprint("changed"))


if __name__ == "__main__":
    unittest.main()
