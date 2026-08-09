from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, cast

from evals.summary_eval_contracts import (
    ARTIFACT_SCHEMA_VERSION,
    LEGACY_ARTIFACT_SCHEMA_VERSION,
    SUPPORTED_ARTIFACT_SCHEMA_VERSIONS,
    DatasetPaper,
    EvaluationArtifact,
    EvaluationRow,
    GateResult,
)


EVALUATOR_VERSION = "summary-quality-v1"


def build_evaluation_artifact(
    *,
    rows: list[EvaluationRow],
    metrics: dict[str, float],
    selection: dict[str, Any],
    gate: GateResult | None,
    now: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
) -> EvaluationArtifact:
    return {
        "artifact_schema_version": ARTIFACT_SCHEMA_VERSION,
        "evaluated_at": now().isoformat(),
        "evaluator_version": EVALUATOR_VERSION,
        "gate": gate,
        "metrics": metrics,
        "selection": selection,
        "rows": rows,
    }


def _parse_artifact_value(value: Any, source: str) -> EvaluationArtifact:
    if not isinstance(value, dict):
        raise RuntimeError(f"Evaluation artifact {source} must be a JSON object.")

    declared_version = value.get("artifact_schema_version")
    schema_version = (
        LEGACY_ARTIFACT_SCHEMA_VERSION
        if declared_version is None
        else declared_version
    )
    if schema_version not in SUPPORTED_ARTIFACT_SCHEMA_VERSIONS:
        raise RuntimeError(
            f"Unsupported evaluation artifact schema {schema_version!r} in {source}."
        )

    for field in ["evaluated_at", "evaluator_version", "metrics", "selection", "rows"]:
        if field not in value:
            raise RuntimeError(f"Evaluation artifact {source} is missing {field}.")

    if not isinstance(value["metrics"], dict):
        raise RuntimeError(f"Evaluation artifact {source} has invalid metrics.")
    if not isinstance(value["selection"], dict):
        raise RuntimeError(f"Evaluation artifact {source} has invalid selection.")
    if not isinstance(value["rows"], list) or not all(
        isinstance(row, dict) for row in value["rows"]
    ):
        raise RuntimeError(f"Evaluation artifact {source} has invalid rows.")

    normalized = {
        **value,
        "artifact_schema_version": schema_version,
        "gate": value.get("gate"),
    }
    return cast(EvaluationArtifact, normalized)


def parse_evaluation_artifact(value: Any) -> EvaluationArtifact:
    return _parse_artifact_value(value, "<memory>")


def load_evaluation_artifact(path: str | Path) -> EvaluationArtifact:
    resolved_path = Path(path)

    try:
        value = json.loads(resolved_path.read_text())
    except FileNotFoundError as error:
        raise RuntimeError(f"Evaluation artifact not found: {resolved_path}") from error
    except json.JSONDecodeError as error:
        raise RuntimeError(
            f"Invalid JSON in evaluation artifact {resolved_path}: {error}"
        ) from error

    return _parse_artifact_value(value, str(resolved_path))


def reusable_candidates_by_arxiv_id(
    artifact: EvaluationArtifact,
    papers: list[DatasetPaper],
    dataset_id: str,
) -> dict[str, EvaluationRow]:
    selection = artifact["selection"]
    artifact_dataset_id = selection.get("dataset_id")
    if artifact_dataset_id and artifact_dataset_id != dataset_id:
        raise RuntimeError(
            "Reusable candidate artifact dataset mismatch: "
            f"expected {dataset_id}, found {artifact_dataset_id}."
        )

    candidates: dict[str, EvaluationRow] = {}
    duplicate_ids: list[str] = []
    for row in artifact["rows"]:
        arxiv_id = row.get("arxiv_id")
        if not isinstance(arxiv_id, str) or not arxiv_id:
            continue
        if arxiv_id in candidates:
            duplicate_ids.append(arxiv_id)
        candidates[arxiv_id] = row

    if duplicate_ids:
        raise RuntimeError(
            "Reusable candidate artifact contains duplicate arXiv IDs: "
            + ", ".join(sorted(set(duplicate_ids)))
        )

    missing_ids = [
        paper["arxiv_id"]
        for paper in papers
        if paper["arxiv_id"] not in candidates
    ]
    if missing_ids:
        raise RuntimeError(
            "Reusable candidate artifact is missing: " + ", ".join(missing_ids)
        )

    return candidates


def render_evaluation_artifact(artifact: EvaluationArtifact) -> str:
    return json.dumps(artifact, indent=2, sort_keys=True)


def write_evaluation_artifact(
    path: str | Path,
    artifact: EvaluationArtifact,
) -> None:
    output_path = Path(path)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(render_evaluation_artifact(artifact))
