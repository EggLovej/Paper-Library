from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal, NotRequired, TypedDict


ARTIFACT_SCHEMA_VERSION = "summary-eval-result-v2"
LEGACY_ARTIFACT_SCHEMA_VERSION = "summary-eval-result-v1"
SUPPORTED_ARTIFACT_SCHEMA_VERSIONS = frozenset(
    {LEGACY_ARTIFACT_SCHEMA_VERSION, ARTIFACT_SCHEMA_VERSION}
)

EvaluationSource = Literal["fixed_dataset", "recent_runs"]
EvaluationStatus = Literal["completed", "failed"]


class DatasetPaper(TypedDict):
    arxiv_id: str
    title: str
    tags: list[str]
    selection_reason: NotRequired[str]


class DatasetManifest(TypedDict):
    id: str
    description: NotRequired[str]
    ratingsPolicy: NotRequired[str]
    papers: list[DatasetPaper]


class GenerationConfig(TypedDict):
    defaultModel: str


class SummaryConfig(TypedDict):
    version: str
    promptText: str
    responseSchema: dict[str, Any]


class GenerationRun(TypedDict, total=False):
    id: str
    paper_id: str | None
    arxiv_id: str
    model: str
    prompt_version: str
    prompt_text: str
    output: dict[str, Any]
    latency_ms: int | None
    created_at: str | None
    paper: dict[str, Any] | None
    dataset_id: str
    dataset_tags: list[str]


class EvaluationRow(TypedDict, total=False):
    paper_id: str | None
    arxiv_id: str
    title: str | None
    paper_rating_context: str | None
    generation_model: str | None
    prompt_version: str | None
    generation_run_id: str | None
    generation_created_at: str | None
    generation_latency_ms: int | None
    generation_output: dict[str, Any] | None
    prompt_fingerprint: str
    dataset_id: str | None
    dataset_tags: list[str] | None
    eval_status: EvaluationStatus
    deterministic_checks: dict[str, bool]
    deterministic_passed: bool
    scores: dict[str, float]
    rationales: dict[str, Any]
    flags: dict[str, bool]
    error: str


class ThresholdConfig(TypedDict):
    version: str
    minimums: dict[str, float]
    maximums: dict[str, float]


class GateResult(TypedDict):
    passed: bool
    violations: list[str]
    threshold_version: str | None
    thresholds_path: str


class EvaluationArtifact(TypedDict):
    artifact_schema_version: str
    evaluated_at: str
    evaluator_version: str
    gate: GateResult | None
    metrics: dict[str, float]
    selection: dict[str, Any]
    rows: list[EvaluationRow]


@dataclass(frozen=True)
class EvaluationConfig:
    source: EvaluationSource
    judge_model: str
    dataset_path: Path
    thresholds_path: Path
    generation_model: str | None = None
    limit: int = 20
    since_days: int = 30
    latest_per_paper: bool = False
    check_thresholds: bool = True
    reuse_candidates_path: Path | None = None

    def __post_init__(self) -> None:
        if self.limit < 1:
            raise ValueError("Evaluation limit must be at least 1.")
        if self.since_days < 1:
            raise ValueError("Evaluation window must be at least one day.")
        if self.source == "recent_runs" and self.reuse_candidates_path is not None:
            raise ValueError("Candidate reuse is only available for the fixed dataset.")


class NoEvaluationData(RuntimeError):
    """Raised when a valid source query has no rows to evaluate."""
