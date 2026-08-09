from __future__ import annotations

import tempfile
import unittest
from contextlib import nullcontext
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path

from evals.summary_eval_artifacts import (
    build_evaluation_artifact,
    load_evaluation_artifact,
    parse_evaluation_artifact,
    reusable_candidates_by_arxiv_id,
    write_evaluation_artifact,
)
from evals.summary_eval_contracts import (
    ARTIFACT_SCHEMA_VERSION,
    LEGACY_ARTIFACT_SCHEMA_VERSION,
    EvaluationConfig,
    NoEvaluationData,
)
from evals.summary_eval_core import FLAG_FIELDS, SCORE_FIELDS
from evals.summary_eval_execution import (
    evaluate_fixed_dataset_item,
    evaluate_generation_run,
)
from evals.summary_eval_gate import evaluate_gate
from evals.summary_eval_mlflow import MlflowReportConfig, log_mlflow_run
from evals.summary_eval_orchestration import (
    EvaluationServices,
    EvaluationStageError,
    run_evaluation,
)
from evals.summary_eval_sources import load_generation_runs


SUMMARY_CONFIG = {
    "version": "summary-v1",
    "promptText": "Summarize carefully.",
    "responseSchema": {"type": "object"},
}

VALID_GENERATION_OUTPUT = {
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


def dataset_paper(arxiv_id: str = "2401.00001") -> dict:
    return {
        "arxiv_id": arxiv_id,
        "title": f"Paper {arxiv_id}",
        "tags": ["representative"],
    }


def completed_row(arxiv_id: str = "2401.00001") -> dict:
    return {
        "arxiv_id": arxiv_id,
        "generation_output": {"overview": "A candidate."},
        "eval_status": "completed",
        "deterministic_passed": True,
        "scores": {field: 4.0 for field in SCORE_FIELDS},
        "rationales": {},
        "flags": {field: False for field in FLAG_FIELDS},
    }


def evaluation_config(
    *,
    source: str = "fixed_dataset",
    reuse_path: Path | None = None,
    check_thresholds: bool = False,
) -> EvaluationConfig:
    return EvaluationConfig(
        source=source,  # type: ignore[arg-type]
        judge_model="judge-model",
        dataset_path=Path("dataset.json"),
        thresholds_path=Path("thresholds.json"),
        reuse_candidates_path=reuse_path,
        check_thresholds=check_thresholds,
    )


class FakeQuery:
    def __init__(self, rows: list[dict]):
        self.rows = rows
        self.calls: list[tuple[str, tuple, dict]] = []

    def _record(self, name: str, *args, **kwargs):
        self.calls.append((name, args, kwargs))
        return self

    def select(self, *args, **kwargs):
        return self._record("select", *args, **kwargs)

    def eq(self, *args, **kwargs):
        return self._record("eq", *args, **kwargs)

    def gte(self, *args, **kwargs):
        return self._record("gte", *args, **kwargs)

    def order(self, *args, **kwargs):
        return self._record("order", *args, **kwargs)

    def limit(self, *args, **kwargs):
        return self._record("limit", *args, **kwargs)

    def execute(self):
        return type("Response", (), {"data": self.rows})()


class FakeSupabase:
    def __init__(self, query: FakeQuery):
        self.query = query
        self.table_name: str | None = None

    def table(self, name: str) -> FakeQuery:
        self.table_name = name
        return self.query


class EvaluationStageTests(unittest.TestCase):
    def test_recent_run_loading_is_bounded_and_offline_testable(self) -> None:
        query = FakeQuery(
            [
                {"id": "new-a", "paper_id": "paper-a"},
                {"id": "new-b", "paper_id": "paper-b"},
                {"id": "old-a", "paper_id": "paper-a"},
            ]
        )
        supabase = FakeSupabase(query)

        rows = load_generation_runs(
            limit=2,
            since_days=7,
            latest_per_paper=True,
            supabase_client=supabase,
            now=datetime(2026, 8, 9, tzinfo=timezone.utc),
        )

        self.assertEqual(supabase.table_name, "paper_generation_runs")
        self.assertEqual([row["id"] for row in rows], ["new-a", "new-b"])
        self.assertIn(("limit", (10,), {}), query.calls)
        self.assertIn(
            (
                "gte",
                ("created_at", "2026-08-02T00:00:00+00:00"),
                {},
            ),
            query.calls,
        )

    def test_fixed_candidate_generation_accepts_offline_boundaries(self) -> None:
        times = iter(
            [
                datetime(2026, 8, 9, 10, 0, 0, tzinfo=timezone.utc),
                datetime(2026, 8, 9, 10, 0, 1, tzinfo=timezone.utc),
                datetime(2026, 8, 9, 10, 0, 1, 250000, tzinfo=timezone.utc),
            ]
        )
        observed: dict[str, object] = {}

        def generate(client, model, pdf_bytes, summary_config):
            observed.update(
                client=client,
                model=model,
                pdf_bytes=pdf_bytes,
                summary_config=summary_config,
            )
            return {"overview": "Generated."}

        def evaluate(client, judge_model, run, *, pdf_bytes):
            observed.update(judge_model=judge_model, run=run)
            self.assertEqual(pdf_bytes, b"pdf")
            return completed_row(run["arxiv_id"])

        row = evaluate_fixed_dataset_item(
            "client",
            "generation-model",
            "judge-model",
            "dataset-v1",
            dataset_paper(),
            SUMMARY_CONFIG,  # type: ignore[arg-type]
            pdf_loader=lambda _: b"pdf",
            candidate_generator=generate,
            row_evaluator=evaluate,
            now=lambda: next(times),
        )

        self.assertEqual(row["eval_status"], "completed")
        self.assertEqual(observed["model"], "generation-model")
        self.assertEqual(observed["run"]["latency_ms"], 250)  # type: ignore[index]

    def test_judge_failure_isolated_to_its_evaluation_row(self) -> None:
        def fail_judge(_client, _model, _run, _pdf_bytes):
            raise ValueError("judge returned invalid JSON")

        row = evaluate_generation_run(
            object(),
            "judge-model",
            {
                "id": "run-1",
                "arxiv_id": "2401.00001",
                "model": "generation-model",
                "prompt_version": "summary-v1",
                "prompt_text": "Summarize carefully.",
                "output": VALID_GENERATION_OUTPUT,
            },
            pdf_loader=lambda _arxiv_id: b"pdf",
            judge=fail_judge,
        )

        self.assertEqual(row["eval_status"], "failed")
        self.assertEqual(row["error"], "judge returned invalid JSON")
        self.assertEqual(row["generation_run_id"], "run-1")

    def test_threshold_evaluation_is_an_independent_stage(self) -> None:
        gate = evaluate_gate(
            {"papers_failed": 1.0},
            {
                "version": "threshold-v1",
                "minimums": {},
                "maximums": {"papers_failed": 0.0},
            },
            "thresholds.json",
        )

        self.assertFalse(gate["passed"])
        self.assertEqual(gate["threshold_version"], "threshold-v1")
        self.assertIn("papers_failed", gate["violations"][0])

    def test_mlflow_reporting_accepts_an_offline_backend(self) -> None:
        class Backend:
            def __init__(self):
                self.params: dict[str, object] = {}
                self.metrics: dict[str, float] = {}
                self.tables: list[str] = []
                self.artifacts: list[str] = []

            def set_experiment(self, name):
                self.params["experiment"] = name

            def start_run(self, **_kwargs):
                return nullcontext()

            def log_param(self, name, value):
                self.params[name] = value

            def log_metric(self, name, value):
                self.metrics[name] = value

            def log_table(self, *, data, artifact_file):
                self.tables.append(artifact_file)
                self.params["table_rows"] = len(next(iter(data.values())))

            def log_artifact(self, path):
                self.artifacts.append(Path(path).name)

        backend = Backend()
        row = completed_row()
        log_mlflow_run(
            [row],  # type: ignore[list-item]
            {"papers_evaluated": 1.0},
            MlflowReportConfig(
                experiment="offline-test",
                judge_model="judge-model",
                source="fixed_dataset",
                limit=5,
                since_days=30,
                latest_per_paper=False,
                dataset_path=Path("dataset.json"),
            ),
            backend=backend,
            trace_logger=lambda _row, _model: "trace-1",
        )

        self.assertEqual(backend.params["experiment"], "offline-test")
        self.assertEqual(backend.metrics["traces_logged"], 1.0)
        self.assertEqual(backend.tables, ["per_paper_results.json"])
        self.assertCountEqual(
            backend.artifacts,
            ["metrics.json", "trace_ids.json"],
        )


class EvaluationOrchestrationTests(unittest.TestCase):
    def test_orchestration_names_the_stage_that_failed(self) -> None:
        def fail_contract():
            raise RuntimeError("broken production config")

        services = replace(
            EvaluationServices(),
            load_production_contract=fail_contract,
        )

        with self.assertRaisesRegex(
            EvaluationStageError,
            "production contract loading.*broken production config",
        ) as raised:
            run_evaluation(evaluation_config(), object(), services)

        self.assertEqual(raised.exception.stage, "production contract loading")

    def test_recent_run_orchestration_reports_an_empty_window(self) -> None:
        services = replace(
            EvaluationServices(),
            load_generation_runs=lambda **_kwargs: [],
        )

        with self.assertRaisesRegex(NoEvaluationData, "No completed"):
            run_evaluation(
                evaluation_config(source="recent_runs"),
                object(),
                services,
            )

    def test_orchestration_contextualizes_an_unexpected_judge_crash(self) -> None:
        def crash_judge(*_args):
            raise RuntimeError("judge client crashed")

        services = replace(
            EvaluationServices(),
            load_generation_runs=lambda **_kwargs: [
                {"id": "run-a", "arxiv_id": "2401.00001"}
            ],
            evaluate_generation_run=crash_judge,
        )

        with self.assertRaisesRegex(
            EvaluationStageError,
            "judge execution.*judge client crashed",
        ):
            run_evaluation(
                evaluation_config(source="recent_runs"),
                object(),
                services,
            )

    def test_candidate_reuse_skips_candidate_generation(self) -> None:
        paper = dataset_paper()
        legacy_artifact = parse_evaluation_artifact(
            {
                "evaluated_at": "2026-08-01T00:00:00+00:00",
                "evaluator_version": "summary-quality-v1",
                "gate": None,
                "metrics": {},
                "selection": {"dataset_id": "dataset-v1"},
                "rows": [completed_row()],
            }
        )
        reused_ids: list[str] = []

        def fail_generation(*_args, **_kwargs):
            raise AssertionError("candidate generation must not run")

        def evaluate_reused(
            _client,
            _judge_model,
            _dataset_id,
            selected_paper,
            _summary_config,
            candidate,
        ):
            reused_ids.append(selected_paper["arxiv_id"])
            return {**candidate, "eval_status": "completed"}

        services = replace(
            EvaluationServices(),
            load_production_contract=lambda: (
                {"defaultModel": "generation-model"},
                SUMMARY_CONFIG,
            ),
            load_fixed_dataset=lambda _path: (
                {"id": "dataset-v1", "papers": [paper]},
                [paper],
            ),
            load_artifact=lambda _path: legacy_artifact,
            evaluate_fixed_item=fail_generation,
            evaluate_reused_candidate=evaluate_reused,
        )

        artifact = run_evaluation(
            evaluation_config(reuse_path=Path("prior.json")),
            object(),
            services,
        )

        self.assertEqual(reused_ids, [paper["arxiv_id"]])
        self.assertTrue(artifact["selection"]["reused_candidates"])
        self.assertEqual(artifact["metrics"]["papers_evaluated"], 1.0)

    def test_partial_judge_failures_are_preserved_and_aggregated(self) -> None:
        runs = [
            {"id": "run-a", "arxiv_id": "2401.00001"},
            {"id": "run-b", "arxiv_id": "2401.00002"},
        ]

        def evaluate(_client, _judge_model, run):
            if run["id"] == "run-b":
                return {
                    "arxiv_id": run["arxiv_id"],
                    "eval_status": "failed",
                    "error": "judge returned invalid JSON",
                }
            return completed_row(run["arxiv_id"])

        services = replace(
            EvaluationServices(),
            load_generation_runs=lambda **_kwargs: runs,
            evaluate_generation_run=evaluate,
        )

        artifact = run_evaluation(
            evaluation_config(source="recent_runs"),
            object(),
            services,
        )

        self.assertEqual(artifact["metrics"]["papers_evaluated"], 1.0)
        self.assertEqual(artifact["metrics"]["papers_failed"], 1.0)
        self.assertEqual(artifact["rows"][1]["error"], "judge returned invalid JSON")


class EvaluationArtifactTests(unittest.TestCase):
    def test_legacy_artifacts_are_read_as_version_one(self) -> None:
        artifact = parse_evaluation_artifact(
            {
                "evaluated_at": "2026-08-01T00:00:00+00:00",
                "evaluator_version": "summary-quality-v1",
                "gate": None,
                "metrics": {},
                "selection": {},
                "rows": [],
            }
        )

        self.assertEqual(
            artifact["artifact_schema_version"],
            LEGACY_ARTIFACT_SCHEMA_VERSION,
        )

    def test_current_artifacts_round_trip_with_an_explicit_schema(self) -> None:
        artifact = build_evaluation_artifact(
            rows=[],
            metrics={"papers_total": 0.0},
            selection={"source": "recent_runs"},
            gate=None,
            now=lambda: datetime(2026, 8, 9, tzinfo=timezone.utc),
        )

        with tempfile.TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "result.json"
            write_evaluation_artifact(path, artifact)
            loaded = load_evaluation_artifact(path)

        self.assertEqual(loaded, artifact)
        self.assertEqual(loaded["artifact_schema_version"], ARTIFACT_SCHEMA_VERSION)

    def test_future_artifact_schemas_fail_clearly(self) -> None:
        with self.assertRaisesRegex(RuntimeError, "Unsupported.*future-v99"):
            parse_evaluation_artifact(
                {
                    "artifact_schema_version": "future-v99",
                    "evaluated_at": "2026-08-01T00:00:00+00:00",
                    "evaluator_version": "summary-quality-v1",
                    "metrics": {},
                    "selection": {},
                    "rows": [],
                }
            )

    def test_reuse_rejects_dataset_mismatch(self) -> None:
        artifact = parse_evaluation_artifact(
            {
                "artifact_schema_version": ARTIFACT_SCHEMA_VERSION,
                "evaluated_at": "2026-08-01T00:00:00+00:00",
                "evaluator_version": "summary-quality-v1",
                "gate": None,
                "metrics": {},
                "selection": {"dataset_id": "different-dataset"},
                "rows": [completed_row()],
            }
        )

        with self.assertRaisesRegex(RuntimeError, "dataset mismatch"):
            reusable_candidates_by_arxiv_id(
                artifact,
                [dataset_paper()],  # type: ignore[list-item]
                "dataset-v1",
            )


if __name__ == "__main__":
    unittest.main()
