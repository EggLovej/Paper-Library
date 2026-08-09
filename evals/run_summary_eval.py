from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path


if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from evals.summary_eval_artifacts import (  # noqa: E402
    render_evaluation_artifact,
    write_evaluation_artifact,
)
from evals.summary_eval_contracts import (  # noqa: E402
    EvaluationConfig,
    NoEvaluationData,
)
from evals.summary_eval_execution import (  # noqa: E402
    get_genai_client,
    prompt_fingerprint,
)
from evals.summary_eval_mlflow import (  # noqa: E402
    MlflowReportConfig,
    log_mlflow_run,
)
from evals.summary_eval_orchestration import (  # noqa: E402
    EvaluationStageError,
    run_evaluation,
)
from evals.summary_eval_sources import (  # noqa: E402
    PROJECT_ROOT,
    load_optional_dotenv,
    select_generation_runs,
)


DEFAULT_EXPERIMENT = "paper-library-summary-quality"
DEFAULT_JUDGE_MODEL = "gemini-3.5-flash"
DEFAULT_DATASET_PATH = PROJECT_ROOT / "evals/datasets/summary_quality_v1.json"
DEFAULT_THRESHOLDS_PATH = PROJECT_ROOT / "evals/summary_quality_thresholds.json"


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description=(
            "Run the fixed ArXiv Sieve summary-quality gate or inspect recent "
            "generations."
        ),
    )
    parser.add_argument("--limit", type=int, default=20)
    parser.add_argument("--since-days", type=int, default=30)
    parser.add_argument(
        "--judge-model",
        default=os.getenv("EVAL_JUDGE_MODEL", DEFAULT_JUDGE_MODEL),
    )
    parser.add_argument("--experiment", default=DEFAULT_EXPERIMENT)
    parser.add_argument(
        "--generation-model",
        default=os.getenv("GEMINI_MODEL"),
        help="Candidate model for the fixed dataset. Defaults to production config.",
    )
    parser.add_argument(
        "--dataset",
        default=str(DEFAULT_DATASET_PATH),
        help="Fixed evaluation dataset manifest.",
    )
    parser.add_argument(
        "--thresholds",
        default=str(DEFAULT_THRESHOLDS_PATH),
        help="Absolute regression thresholds for the fixed dataset.",
    )
    parser.add_argument(
        "--recent-runs",
        action="store_true",
        help="Evaluate recent tracked production runs instead of the fixed corpus.",
    )
    parser.add_argument(
        "--latest-per-paper",
        action="store_true",
        help="Evaluate only the newest completed generation for each paper.",
    )
    parser.add_argument(
        "--no-check",
        action="store_true",
        help="Report metrics without failing on fixed-corpus thresholds.",
    )
    parser.add_argument(
        "--log-mlflow",
        action="store_true",
        help="Log rows, metrics, and traces to MLflow.",
    )
    parser.add_argument("--output", help="Write the complete JSON result here.")
    parser.add_argument(
        "--reuse-candidates",
        help="Reuse generated outputs from an earlier compatible result.",
    )
    return parser.parse_args(argv)


def _evaluation_config(args: argparse.Namespace) -> EvaluationConfig:
    return EvaluationConfig(
        source="recent_runs" if args.recent_runs else "fixed_dataset",
        judge_model=args.judge_model,
        dataset_path=Path(args.dataset),
        thresholds_path=Path(args.thresholds),
        generation_model=args.generation_model,
        limit=args.limit,
        since_days=args.since_days,
        latest_per_paper=args.latest_per_paper,
        check_thresholds=not args.no_check,
        reuse_candidates_path=(
            Path(args.reuse_candidates) if args.reuse_candidates else None
        ),
    )


def main(argv: list[str] | None = None) -> int:
    load_optional_dotenv()
    args = parse_args(argv or sys.argv[1:])

    try:
        config = _evaluation_config(args)
        artifact = run_evaluation(config, get_genai_client())

        if args.output:
            write_evaluation_artifact(args.output, artifact)

        if args.log_mlflow:
            log_mlflow_run(
                rows=artifact["rows"],
                metrics=artifact["metrics"],
                config=MlflowReportConfig(
                    experiment=args.experiment,
                    judge_model=config.judge_model,
                    source=config.source,
                    limit=config.limit,
                    since_days=config.since_days,
                    latest_per_paper=config.latest_per_paper,
                    dataset_path=config.dataset_path,
                ),
            )
    except NoEvaluationData as error:
        print(str(error))
        return 0
    except (EvaluationStageError, RuntimeError, ValueError, OSError) as error:
        print(f"Evaluation failed: {error}", file=sys.stderr)
        return 2

    print(render_evaluation_artifact(artifact))
    gate = artifact["gate"]
    return 1 if gate is not None and not gate["passed"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
