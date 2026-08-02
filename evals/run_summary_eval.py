from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.request import urlopen

try:
    from evals.summary_eval_core import (
        aggregate_results,
        build_judge_prompt,
        deterministic_checks,
        evaluate_thresholds,
        parse_judge_response,
        strip_json_fences,
        validate_dataset,
    )
except ModuleNotFoundError:
    from summary_eval_core import (
        aggregate_results,
        build_judge_prompt,
        deterministic_checks,
        evaluate_thresholds,
        parse_judge_response,
        strip_json_fences,
        validate_dataset,
    )


DEFAULT_EXPERIMENT = "paper-library-summary-quality"
DEFAULT_JUDGE_MODEL = "gemini-3.5-flash"
EVALUATOR_VERSION = "summary-quality-v1"
PROJECT_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DATASET_PATH = PROJECT_ROOT / "evals/datasets/summary_quality_v1.json"
DEFAULT_THRESHOLDS_PATH = PROJECT_ROOT / "evals/summary_quality_thresholds.json"
GENERATION_CONFIG_PATH = PROJECT_ROOT / "config/paper-generation.json"
SUMMARY_CONFIG_PATH = PROJECT_ROOT / "config/paper-summary.json"


def load_optional_dotenv() -> None:
    try:
        from dotenv import load_dotenv
    except ImportError:
        return

    load_dotenv(Path(__file__).resolve().parents[1] / ".env.local")


def require_env(name: str) -> str:
    value = os.getenv(name)

    if not value:
        raise RuntimeError(f"Missing required environment variable: {name}")

    return value


def load_json_file(path: str | Path) -> dict[str, Any]:
    resolved_path = Path(path)

    try:
        value = json.loads(resolved_path.read_text())
    except FileNotFoundError as error:
        raise RuntimeError(f"Configuration file not found: {resolved_path}") from error
    except json.JSONDecodeError as error:
        raise RuntimeError(f"Invalid JSON in {resolved_path}: {error}") from error

    if not isinstance(value, dict):
        raise RuntimeError(f"Expected a JSON object in {resolved_path}.")

    return value


def load_production_contract() -> tuple[dict[str, Any], dict[str, Any]]:
    generation_config = load_json_file(GENERATION_CONFIG_PATH)
    summary_config = load_json_file(SUMMARY_CONFIG_PATH)

    for field in ["version", "promptText", "responseSchema"]:
        if field not in summary_config:
            raise RuntimeError(f"Summary configuration is missing {field}.")
    if not generation_config.get("defaultModel"):
        raise RuntimeError("Generation configuration is missing defaultModel.")

    return generation_config, summary_config


def prompt_fingerprint(prompt_text: str) -> str:
    return hashlib.sha256(prompt_text.encode("utf-8")).hexdigest()


def load_fixed_dataset(path: str | Path) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    dataset = load_json_file(path)
    return dataset, validate_dataset(dataset)


def get_supabase_client():
    try:
        from supabase import create_client
    except ImportError as error:
        raise RuntimeError(
            "Missing dependency: supabase. Install evals/requirements.txt."
        ) from error

    supabase_url = require_env("NEXT_PUBLIC_SUPABASE_URL")
    supabase_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY") or os.getenv(
        "SUPABASE_SECRET_KEY"
    )

    if not supabase_key:
        raise RuntimeError(
            "Missing required environment variable: SUPABASE_SERVICE_ROLE_KEY"
        )

    return create_client(supabase_url, supabase_key)


def get_genai_client():
    try:
        from google import genai
    except ImportError as error:
        raise RuntimeError(
            "Missing dependency: google-genai. Install evals/requirements.txt."
        ) from error

    return genai.Client(api_key=require_env("GEMINI_API_KEY"))


def select_generation_runs(
    rows: list[dict[str, Any]],
    limit: int,
    latest_per_paper: bool = False,
) -> list[dict[str, Any]]:
    if not latest_per_paper:
        return rows[:limit]

    latest_by_paper: dict[str, dict[str, Any]] = {}

    for row in rows:
        paper_id = row.get("paper_id")
        if paper_id and paper_id not in latest_by_paper:
            latest_by_paper[paper_id] = row
        if len(latest_by_paper) >= limit:
            break

    return list(latest_by_paper.values())


def load_generation_runs(
    limit: int,
    since_days: int,
    latest_per_paper: bool = False,
) -> list[dict[str, Any]]:
    supabase = get_supabase_client()
    since = datetime.now(timezone.utc) - timedelta(days=since_days)
    response = (
        supabase.table("paper_generation_runs")
        .select(
            "id, paper_id, arxiv_id, model, prompt_version, prompt_text, output, latency_ms, created_at, paper:papers(id, title, rating, processing_model)"
        )
        .eq("status", "completed")
        .gte("created_at", since.isoformat())
        .order("created_at", desc=True)
        .limit(limit * 5 if latest_per_paper else limit)
        .execute()
    )

    if not latest_per_paper:
        return select_generation_runs(response.data or [], limit)

    return select_generation_runs(response.data or [], limit, latest_per_paper=True)


def fetch_arxiv_pdf(arxiv_id: str) -> bytes:
    with urlopen(f"https://arxiv.org/pdf/{arxiv_id}", timeout=45) as response:
        if response.status != 200:
            raise RuntimeError(f"Could not fetch arXiv PDF ({response.status}).")
        return response.read()


def generate_candidate_summary(
    client,
    model: str,
    pdf_bytes: bytes,
    summary_config: dict[str, Any],
) -> dict[str, Any]:
    try:
        from google.genai import types
    except ImportError as error:
        raise RuntimeError(
            "Missing dependency: google-genai. Install evals/requirements.txt."
        ) from error

    response = client.models.generate_content(
        model=model,
        contents=[
            types.Part.from_bytes(data=pdf_bytes, mime_type="application/pdf"),
            summary_config["promptText"],
        ],
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_json_schema=summary_config["responseSchema"],
            temperature=0,
        ),
    )

    try:
        output = json.loads(strip_json_fences(response.text or ""))
    except json.JSONDecodeError as error:
        raise RuntimeError(f"Candidate generation returned invalid JSON: {error}") from error

    if not isinstance(output, dict):
        raise RuntimeError("Candidate generation must return a JSON object.")

    return output


def judge_generation(
    client,
    model: str,
    generation_run: dict[str, Any],
    pdf_bytes: bytes | None = None,
) -> dict[str, Any]:
    try:
        from google.genai import types
    except ImportError as error:
        raise RuntimeError(
            "Missing dependency: google-genai. Install evals/requirements.txt."
        ) from error

    source_pdf = pdf_bytes or fetch_arxiv_pdf(generation_run["arxiv_id"])
    response = client.models.generate_content(
        model=model,
        contents=[
            types.Part.from_bytes(data=source_pdf, mime_type="application/pdf"),
            build_judge_prompt(generation_run),
        ],
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            temperature=0,
        ),
    )

    return parse_judge_response(response.text or "")


def evaluate_generation_run(
    client,
    judge_model: str,
    generation_run: dict[str, Any],
    pdf_bytes: bytes | None = None,
) -> dict[str, Any]:
    base_row = {
        "paper_id": generation_run.get("paper_id"),
        "arxiv_id": generation_run.get("arxiv_id"),
        "title": (generation_run.get("paper") or {}).get("title"),
        "paper_rating_context": (generation_run.get("paper") or {}).get("rating"),
        "generation_model": generation_run.get("model"),
        "prompt_version": generation_run.get("prompt_version"),
        "generation_run_id": generation_run.get("id"),
        "generation_created_at": generation_run.get("created_at"),
        "generation_latency_ms": generation_run.get("latency_ms"),
        "generation_output": generation_run.get("output"),
        "prompt_fingerprint": prompt_fingerprint(
            str(generation_run.get("prompt_text") or "")
        ),
        "dataset_id": generation_run.get("dataset_id"),
        "dataset_tags": generation_run.get("dataset_tags"),
    }

    try:
        deterministic = deterministic_checks(generation_run.get("output"))
        judged = judge_generation(
            client,
            judge_model,
            generation_run,
            pdf_bytes=pdf_bytes,
        )

        return {
            **base_row,
            "eval_status": "completed",
            "deterministic_checks": deterministic.checks,
            "deterministic_passed": deterministic.passed,
            "scores": judged["scores"],
            "rationales": judged["rationales"],
            "flags": judged["flags"],
        }
    except Exception as error:
        return {
            **base_row,
            "eval_status": "failed",
            "error": str(error),
        }


def evaluate_fixed_dataset_item(
    client,
    generation_model: str,
    judge_model: str,
    dataset_id: str,
    paper: dict[str, Any],
    summary_config: dict[str, Any],
) -> dict[str, Any]:
    started_at = datetime.now(timezone.utc)
    base_run = {
        "id": f"candidate:{dataset_id}:{paper['arxiv_id']}",
        "paper_id": None,
        "arxiv_id": paper["arxiv_id"],
        "model": generation_model,
        "prompt_version": summary_config["version"],
        "prompt_text": summary_config["promptText"],
        "created_at": started_at.isoformat(),
        "paper": {"title": paper["title"], "rating": None},
        "dataset_id": dataset_id,
        "dataset_tags": paper.get("tags", []),
    }

    try:
        pdf_bytes = fetch_arxiv_pdf(paper["arxiv_id"])
        generation_started_at = datetime.now(timezone.utc)
        output = generate_candidate_summary(
            client,
            generation_model,
            pdf_bytes,
            summary_config,
        )
        generation_latency_ms = int(
            (datetime.now(timezone.utc) - generation_started_at).total_seconds()
            * 1000
        )
        return evaluate_generation_run(
            client,
            judge_model,
            {
                **base_run,
                "output": output,
                "latency_ms": generation_latency_ms,
            },
            pdf_bytes=pdf_bytes,
        )
    except Exception as error:
        return {
            "paper_id": None,
            "arxiv_id": paper["arxiv_id"],
            "title": paper["title"],
            "paper_rating_context": None,
            "generation_model": generation_model,
            "prompt_version": summary_config["version"],
            "prompt_fingerprint": prompt_fingerprint(summary_config["promptText"]),
            "generation_run_id": base_run["id"],
            "generation_created_at": base_run["created_at"],
            "generation_output": None,
            "dataset_id": dataset_id,
            "dataset_tags": paper.get("tags", []),
            "eval_status": "failed",
            "error": str(error),
        }


def evaluate_reused_candidate(
    client,
    judge_model: str,
    dataset_id: str,
    paper: dict[str, Any],
    summary_config: dict[str, Any],
    candidate: dict[str, Any],
) -> dict[str, Any]:
    output = candidate.get("generation_output")

    if not isinstance(output, dict):
        return {
            **candidate,
            "eval_status": "failed",
            "error": "Reusable candidate is missing generation_output.",
        }

    generation_run = {
        "id": candidate.get("generation_run_id")
        or f"candidate:{dataset_id}:{paper['arxiv_id']}",
        "paper_id": None,
        "arxiv_id": paper["arxiv_id"],
        "model": candidate.get("generation_model"),
        "prompt_version": candidate.get("prompt_version")
        or summary_config["version"],
        "prompt_text": summary_config["promptText"],
        "output": output,
        "latency_ms": candidate.get("generation_latency_ms"),
        "created_at": candidate.get("generation_created_at"),
        "paper": {"title": paper["title"], "rating": None},
        "dataset_id": dataset_id,
        "dataset_tags": paper.get("tags", []),
    }

    try:
        pdf_bytes = fetch_arxiv_pdf(paper["arxiv_id"])
        return evaluate_generation_run(
            client,
            judge_model,
            generation_run,
            pdf_bytes=pdf_bytes,
        )
    except Exception as error:
        return {
            **candidate,
            "eval_status": "failed",
            "error": str(error),
        }


def log_genai_trace_for_row(row: dict[str, Any], args: argparse.Namespace) -> str | None:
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
            "judge_model": str(args.judge_model),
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
        source_id=args.judge_model,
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
            metadata={
                "judge_model": args.judge_model,
                "scale": "1-5",
            },
        )

    for flag_name, flag_value in (row.get("flags") or {}).items():
        mlflow.log_feedback(
            trace_id=trace_id,
            name=f"flag_{flag_name}",
            value=bool(flag_value),
            source=judge_source,
            metadata={"judge_model": args.judge_model},
        )

    return trace_id


def log_mlflow_run(
    rows: list[dict[str, Any]],
    metrics: dict[str, float],
    args: argparse.Namespace,
) -> None:
    try:
        import mlflow
    except ImportError as error:
        raise RuntimeError(
            "Missing dependency: mlflow. Install evals/requirements.txt."
        ) from error

    if os.getenv("MLFLOW_TRACKING_URI"):
        mlflow.set_tracking_uri(os.environ["MLFLOW_TRACKING_URI"])

    mlflow.set_experiment(args.experiment)

    with mlflow.start_run(run_name=f"summary-eval-{datetime.now(timezone.utc).date()}"):
        mlflow.log_param("judge_model", args.judge_model)
        mlflow.log_param("limit", args.limit)
        mlflow.log_param("since_days", args.since_days)
        mlflow.log_param("latest_per_paper", args.latest_per_paper)
        mlflow.log_param("source", "recent_runs" if args.recent_runs else "fixed_dataset")
        mlflow.log_param("dataset", "" if args.recent_runs else str(args.dataset))

        prompt_versions = sorted(
            {
                row.get("prompt_version")
                for row in rows
                if row.get("prompt_version")
            }
        )
        generation_models = sorted(
            {
                row.get("generation_model")
                for row in rows
                if row.get("generation_model")
            }
        )

        mlflow.log_param("prompt_versions", ",".join(prompt_versions))
        mlflow.log_param("generation_models", ",".join(generation_models))

        for key, value in metrics.items():
            mlflow.log_metric(key, value)

        trace_ids = [
            trace_id
            for row in rows
            if (trace_id := log_genai_trace_for_row(row, args))
        ]
        mlflow.log_metric("traces_logged", float(len(trace_ids)))

        artifact_text = json.dumps(rows, indent=2, sort_keys=True)
        if hasattr(mlflow, "log_table"):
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
            mlflow.log_table(
                data=table_data,
                artifact_file="per_paper_results.json",
            )
        else:
            mlflow.log_text(artifact_text, "per_paper_results.json")

        with tempfile.TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "metrics.json"
            path.write_text(json.dumps(metrics, indent=2, sort_keys=True))
            mlflow.log_artifact(str(path))

            trace_path = Path(temp_dir) / "trace_ids.json"
            trace_path.write_text(json.dumps(trace_ids, indent=2, sort_keys=True))
            mlflow.log_artifact(str(trace_path))


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Run the fixed ArXiv Sieve summary-quality gate or inspect recent generations.",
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
        help="Candidate model for the fixed dataset. Defaults to the production config.",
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
        help="Evaluate recent tracked production runs instead of generating the fixed corpus.",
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
    parser.add_argument(
        "--output",
        help="Write the complete JSON result to this path.",
    )
    parser.add_argument(
        "--reuse-candidates",
        help="Reuse generation_output rows from an earlier result and rerun only the judge.",
    )

    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    load_optional_dotenv()
    args = parse_args(argv or sys.argv[1:])
    client = get_genai_client()
    generation_config, summary_config = load_production_contract()

    if args.recent_runs:
        generation_runs = load_generation_runs(
            limit=max(args.limit, 1),
            since_days=max(args.since_days, 1),
            latest_per_paper=args.latest_per_paper,
        )

        if not generation_runs:
            print("No completed generation runs found for the selected window.")
            return 0

        rows = [
            evaluate_generation_run(client, args.judge_model, generation_run)
            for generation_run in generation_runs
        ]
        selection: dict[str, Any] = {
            "source": "recent_runs",
            "generation_runs_loaded": len(generation_runs),
            "latest_per_paper": args.latest_per_paper,
            "since_days": max(args.since_days, 1),
        }
    else:
        dataset, papers = load_fixed_dataset(args.dataset)
        generation_model = args.generation_model or generation_config["defaultModel"]
        dataset_id = str(dataset.get("id") or Path(args.dataset).stem)
        if args.reuse_candidates:
            prior_result = load_json_file(args.reuse_candidates)
            prior_rows = {
                row.get("arxiv_id"): row
                for row in prior_result.get("rows", [])
                if isinstance(row, dict) and row.get("arxiv_id")
            }
            missing_ids = [
                paper["arxiv_id"]
                for paper in papers
                if paper["arxiv_id"] not in prior_rows
            ]
            if missing_ids:
                raise RuntimeError(
                    "Reusable candidate artifact is missing: " + ", ".join(missing_ids)
                )
            rows = [
                evaluate_reused_candidate(
                    client,
                    args.judge_model,
                    dataset_id,
                    paper,
                    summary_config,
                    prior_rows[paper["arxiv_id"]],
                )
                for paper in papers
            ]
        else:
            rows = [
                evaluate_fixed_dataset_item(
                    client,
                    generation_model,
                    args.judge_model,
                    dataset_id,
                    paper,
                    summary_config,
                )
                for paper in papers
            ]
        selection = {
            "source": "fixed_dataset",
            "dataset_id": dataset_id,
            "dataset_path": str(args.dataset),
            "papers_loaded": len(papers),
            "generation_model": generation_model,
            "judge_model": args.judge_model,
            "prompt_version": summary_config["version"],
            "prompt_fingerprint": prompt_fingerprint(summary_config["promptText"]),
            "reused_candidates": bool(args.reuse_candidates),
        }

    metrics = aggregate_results(rows)
    gate = None

    if not args.recent_runs and not args.no_check:
        threshold_config = load_json_file(args.thresholds)
        threshold_result = evaluate_thresholds(metrics, threshold_config)
        gate = {
            "passed": threshold_result.passed,
            "violations": threshold_result.violations,
            "threshold_version": threshold_config.get("version"),
            "thresholds_path": str(args.thresholds),
        }

    result = {
        "evaluated_at": datetime.now(timezone.utc).isoformat(),
        "evaluator_version": EVALUATOR_VERSION,
        "gate": gate,
        "metrics": metrics,
        "selection": selection,
        "rows": rows,
    }

    if args.log_mlflow:
        log_mlflow_run(rows=rows, metrics=metrics, args=args)

    result_text = json.dumps(result, indent=2, sort_keys=True)

    if args.output:
        output_path = Path(args.output)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(result_text)

    print(result_text)

    return 1 if gate is not None and not gate["passed"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
