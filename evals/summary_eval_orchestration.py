from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Callable, cast

from evals.summary_eval_artifacts import (
    build_evaluation_artifact,
    load_evaluation_artifact,
    reusable_candidates_by_arxiv_id,
)
from evals.summary_eval_contracts import (
    DatasetManifest,
    DatasetPaper,
    EvaluationArtifact,
    EvaluationConfig,
    EvaluationRow,
    GenerationConfig,
    GenerationRun,
    GateResult,
    NoEvaluationData,
    SummaryConfig,
    ThresholdConfig,
)
from evals.summary_eval_core import aggregate_results
from evals.summary_eval_execution import (
    evaluate_fixed_dataset_item,
    evaluate_generation_run,
    evaluate_reused_candidate,
    prompt_fingerprint,
)
from evals.summary_eval_gate import evaluate_gate, load_threshold_config
from evals.summary_eval_sources import (
    load_fixed_dataset,
    load_generation_runs,
    load_production_contract,
)


class EvaluationStageError(RuntimeError):
    def __init__(self, stage: str, cause: Exception):
        super().__init__(f"Evaluation stage '{stage}' failed: {cause}")
        self.stage = stage


@dataclass(frozen=True)
class EvaluationServices:
    load_production_contract: Callable[
        [], tuple[GenerationConfig, SummaryConfig]
    ] = load_production_contract
    load_fixed_dataset: Callable[
        [Any], tuple[DatasetManifest, list[DatasetPaper]]
    ] = load_fixed_dataset
    load_generation_runs: Callable[..., list[GenerationRun]] = load_generation_runs
    load_artifact: Callable[[Any], EvaluationArtifact] = load_evaluation_artifact
    index_reusable_candidates: Callable[
        [EvaluationArtifact, list[DatasetPaper], str], dict[str, EvaluationRow]
    ] = reusable_candidates_by_arxiv_id
    evaluate_generation_run: Callable[..., EvaluationRow] = evaluate_generation_run
    evaluate_fixed_item: Callable[..., EvaluationRow] = evaluate_fixed_dataset_item
    evaluate_reused_candidate: Callable[..., EvaluationRow] = (
        evaluate_reused_candidate
    )
    load_threshold_config: Callable[[Any], ThresholdConfig] = load_threshold_config
    evaluate_gate: Callable[
        [dict[str, float], ThresholdConfig, Any], GateResult
    ] = evaluate_gate
    build_artifact: Callable[..., EvaluationArtifact] = build_evaluation_artifact
    now: Callable[[], datetime] = lambda: datetime.now(timezone.utc)


def _stage(name: str, operation: Callable[[], Any]) -> Any:
    try:
        return operation()
    except NoEvaluationData:
        raise
    except Exception as error:
        raise EvaluationStageError(name, error) from error


def _evaluate_recent_runs(
    config: EvaluationConfig,
    client: Any,
    services: EvaluationServices,
) -> tuple[list[EvaluationRow], dict[str, Any]]:
    runs = cast(
        list[GenerationRun],
        _stage(
            "recent-run loading",
            lambda: services.load_generation_runs(
                limit=config.limit,
                since_days=config.since_days,
                latest_per_paper=config.latest_per_paper,
            ),
        ),
    )
    if not runs:
        raise NoEvaluationData(
            "No completed generation runs found for the selected window."
        )

    rows = cast(
        list[EvaluationRow],
        _stage(
            "judge execution",
            lambda: [
                services.evaluate_generation_run(client, config.judge_model, run)
                for run in runs
            ],
        ),
    )
    selection = {
        "source": "recent_runs",
        "generation_runs_loaded": len(runs),
        "latest_per_paper": config.latest_per_paper,
        "since_days": config.since_days,
    }
    return rows, selection


def _evaluate_fixed_dataset(
    config: EvaluationConfig,
    client: Any,
    services: EvaluationServices,
) -> tuple[list[EvaluationRow], dict[str, Any]]:
    generation_config, summary_config = cast(
        tuple[GenerationConfig, SummaryConfig],
        _stage("production contract loading", services.load_production_contract),
    )
    dataset, papers = cast(
        tuple[DatasetManifest, list[DatasetPaper]],
        _stage(
            "fixed-dataset loading",
            lambda: services.load_fixed_dataset(config.dataset_path),
        ),
    )
    generation_model = config.generation_model or generation_config["defaultModel"]
    dataset_id = dataset["id"]

    if config.reuse_candidates_path is not None:
        artifact = cast(
            EvaluationArtifact,
            _stage(
                "candidate artifact loading",
                lambda: services.load_artifact(config.reuse_candidates_path),
            ),
        )
        candidates = cast(
            dict[str, EvaluationRow],
            _stage(
                "candidate reuse validation",
                lambda: services.index_reusable_candidates(
                    artifact,
                    papers,
                    dataset_id,
                ),
            ),
        )
        rows = cast(
            list[EvaluationRow],
            _stage(
                "reused-candidate judge execution",
                lambda: [
                    services.evaluate_reused_candidate(
                        client,
                        config.judge_model,
                        dataset_id,
                        paper,
                        summary_config,
                        candidates[paper["arxiv_id"]],
                    )
                    for paper in papers
                ],
            ),
        )
    else:
        rows = cast(
            list[EvaluationRow],
            _stage(
                "fixed-dataset generation and judge execution",
                lambda: [
                    services.evaluate_fixed_item(
                        client,
                        generation_model,
                        config.judge_model,
                        dataset_id,
                        paper,
                        summary_config,
                    )
                    for paper in papers
                ],
            ),
        )

    selection = {
        "source": "fixed_dataset",
        "dataset_id": dataset_id,
        "dataset_path": str(config.dataset_path),
        "papers_loaded": len(papers),
        "generation_model": generation_model,
        "judge_model": config.judge_model,
        "prompt_version": summary_config["version"],
        "prompt_fingerprint": prompt_fingerprint(summary_config["promptText"]),
        "reused_candidates": config.reuse_candidates_path is not None,
    }
    return rows, selection


def run_evaluation(
    config: EvaluationConfig,
    client: Any,
    services: EvaluationServices | None = None,
) -> EvaluationArtifact:
    runtime = services or EvaluationServices()
    if config.source == "recent_runs":
        rows, selection = _evaluate_recent_runs(config, client, runtime)
    else:
        rows, selection = _evaluate_fixed_dataset(config, client, runtime)

    metrics = aggregate_results(cast(list[dict[str, Any]], rows))
    gate: GateResult | None = None
    if config.source == "fixed_dataset" and config.check_thresholds:
        threshold_config = cast(
            ThresholdConfig,
            _stage(
                "threshold loading",
                lambda: runtime.load_threshold_config(config.thresholds_path),
            ),
        )
        gate = cast(
            GateResult,
            _stage(
                "threshold evaluation",
                lambda: runtime.evaluate_gate(
                    metrics,
                    threshold_config,
                    config.thresholds_path,
                ),
            ),
        )

    return cast(
        EvaluationArtifact,
        _stage(
            "artifact assembly",
            lambda: runtime.build_artifact(
                rows=rows,
                metrics=metrics,
                selection=selection,
                gate=gate,
                now=runtime.now,
            ),
        ),
    )
