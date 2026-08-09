from __future__ import annotations

import json
import os
import tempfile
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from evals.summary_eval_contracts import EvaluationRow, EvaluationSource


@dataclass(frozen=True)
class MlflowReportConfig:
    experiment: str
    judge_model: str
    source: EvaluationSource
    limit: int
    since_days: int
    latest_per_paper: bool
    dataset_path: Path


def log_genai_trace_for_row(
    row: EvaluationRow,
    judge_model: str,
) -> str | None:
    try:
        import mlflow
        from mlflow.entities import AssessmentSource, AssessmentSourceType
    except ImportError:
        return None

    with mlflow.start_span(
        name="paper-summary-evaluation",
        span_type="LLM",
        attributes={
            "paper_id": str(row.get("paper_id")),
            "arxiv_id": str(row.get("arxiv_id")),
            "prompt_version": str(row.get("prompt_version")),
            "generation_model": str(row.get("generation_model")),
            "judge_model": judge_model,
            "generation_run_id": str(row.get("generation_run_id")),
            "eval_status": str(row.get("eval_status")),
            "generation_latency_ms": row.get("generation_latency_ms"),
            "prompt_fingerprint": str(row.get("prompt_fingerprint")),
            "dataset_id": str(row.get("dataset_id")),
            "paper_rating_context": str(row.get("paper_rating_context")),
        },
    ) as span:
        span.set_inputs(
            {
                "arxiv_id": row.get("arxiv_id"),
                "paper_id": row.get("paper_id"),
                "title": row.get("title"),
                "prompt_version": row.get("prompt_version"),
                "paper_rating_context": row.get("paper_rating_context"),
            }
        )
        span.set_outputs(row.get("generation_output"))
        trace_id = span.trace_id

    mlflow.flush_trace_async_logging()

    code_source = AssessmentSource(
        source_type=AssessmentSourceType.CODE,
        source_id="summary_eval_core",
    )
    judge_source = AssessmentSource(
        source_type=AssessmentSourceType.LLM_JUDGE,
        source_id=judge_model,
    )

    if row.get("eval_status") != "completed":
        mlflow.log_feedback(
            trace_id=trace_id,
            name="evaluation_error",
            error=RuntimeError(row.get("error") or "Unknown evaluation error."),
            source=code_source,
        )
        return trace_id

    mlflow.log_feedback(
        trace_id=trace_id,
        name="deterministic_checks_passed",
        value=bool(row.get("deterministic_passed")),
        source=code_source,
        rationale="Required fields, project idea count, and variant checks.",
    )

    for check_name, check_value in (row.get("deterministic_checks") or {}).items():
        mlflow.log_feedback(
            trace_id=trace_id,
            name=f"check_{check_name}",
            value=bool(check_value),
            source=code_source,
        )

    for score_name, score_value in (row.get("scores") or {}).items():
        mlflow.log_feedback(
            trace_id=trace_id,
            name=score_name,
            value=float(score_value),
            source=judge_source,
            rationale=(row.get("rationales") or {}).get(score_name),
            metadata={"judge_model": judge_model, "scale": "1-5"},
        )

    for flag_name, flag_value in (row.get("flags") or {}).items():
        mlflow.log_feedback(
            trace_id=trace_id,
            name=f"flag_{flag_name}",
            value=bool(flag_value),
            source=judge_source,
            metadata={"judge_model": judge_model},
        )

    return trace_id


def log_mlflow_run(
    rows: list[EvaluationRow],
    metrics: dict[str, float],
    config: MlflowReportConfig,
    *,
    backend: Any | None = None,
    trace_logger: Callable[[EvaluationRow, str], str | None] = (
        log_genai_trace_for_row
    ),
) -> None:
    if backend is None:
        try:
            import mlflow as backend
        except ImportError as error:
            raise RuntimeError(
                "Missing dependency: mlflow. Install evals/requirements.txt."
            ) from error

    if os.getenv("MLFLOW_TRACKING_URI"):
        backend.set_tracking_uri(os.environ["MLFLOW_TRACKING_URI"])

    backend.set_experiment(config.experiment)

    with backend.start_run(
        run_name=f"summary-eval-{datetime.now(timezone.utc).date()}"
    ):
        backend.log_param("judge_model", config.judge_model)
        backend.log_param("limit", config.limit)
        backend.log_param("since_days", config.since_days)
        backend.log_param("latest_per_paper", config.latest_per_paper)
        backend.log_param("source", config.source)
        backend.log_param(
            "dataset",
            "" if config.source == "recent_runs" else str(config.dataset_path),
        )

        prompt_versions = sorted(
            {
                str(row["prompt_version"])
                for row in rows
                if row.get("prompt_version")
            }
        )
        generation_models = sorted(
            {
                str(row["generation_model"])
                for row in rows
                if row.get("generation_model")
            }
        )

        backend.log_param("prompt_versions", ",".join(prompt_versions))
        backend.log_param("generation_models", ",".join(generation_models))

        for key, value in metrics.items():
            backend.log_metric(key, value)

        trace_ids = [
            trace_id
            for row in rows
            if (trace_id := trace_logger(row, config.judge_model))
        ]
        backend.log_metric("traces_logged", float(len(trace_ids)))

        artifact_text = json.dumps(rows, indent=2, sort_keys=True)
        if hasattr(backend, "log_table"):
            table_columns = sorted({key for row in rows for key in row.keys()})
            table_data = {
                column: [
                    json.dumps(row.get(column), sort_keys=True)
                    if isinstance(row.get(column), (dict, list))
                    else row.get(column)
                    for row in rows
                ]
                for column in table_columns
            }
            backend.log_table(data=table_data, artifact_file="per_paper_results.json")
        else:
            backend.log_text(artifact_text, "per_paper_results.json")

        with tempfile.TemporaryDirectory() as temp_dir:
            metrics_path = Path(temp_dir) / "metrics.json"
            metrics_path.write_text(json.dumps(metrics, indent=2, sort_keys=True))
            backend.log_artifact(str(metrics_path))

            trace_path = Path(temp_dir) / "trace_ids.json"
            trace_path.write_text(json.dumps(trace_ids, indent=2, sort_keys=True))
            backend.log_artifact(str(trace_path))
