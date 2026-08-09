from __future__ import annotations

import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, cast

from evals.summary_eval_contracts import (
    DatasetManifest,
    DatasetPaper,
    GenerationConfig,
    GenerationRun,
    SummaryConfig,
)
from evals.summary_eval_core import validate_dataset


PROJECT_ROOT = Path(__file__).resolve().parents[1]
GENERATION_CONFIG_PATH = PROJECT_ROOT / "config/paper-generation.json"
SUMMARY_CONFIG_PATH = PROJECT_ROOT / "config/paper-summary.json"


def load_optional_dotenv() -> None:
    try:
        from dotenv import load_dotenv
    except ImportError:
        return

    load_dotenv(PROJECT_ROOT / ".env.local")


def require_env(name: str) -> str:
    value = os.getenv(name)

    if not value:
        raise RuntimeError(f"Missing required environment variable: {name}")

    return value


def load_json_object(path: str | Path, *, label: str = "Configuration") -> dict[str, Any]:
    resolved_path = Path(path)

    try:
        value = json.loads(resolved_path.read_text())
    except FileNotFoundError as error:
        raise RuntimeError(f"{label} file not found: {resolved_path}") from error
    except json.JSONDecodeError as error:
        raise RuntimeError(f"Invalid JSON in {resolved_path}: {error}") from error

    if not isinstance(value, dict):
        raise RuntimeError(f"Expected a JSON object in {resolved_path}.")

    return value


def load_production_contract(
    generation_path: str | Path = GENERATION_CONFIG_PATH,
    summary_path: str | Path = SUMMARY_CONFIG_PATH,
) -> tuple[GenerationConfig, SummaryConfig]:
    generation_value = load_json_object(generation_path)
    summary_value = load_json_object(summary_path)

    default_model = generation_value.get("defaultModel")
    if not isinstance(default_model, str) or not default_model:
        raise RuntimeError("Generation configuration is missing defaultModel.")

    version = summary_value.get("version")
    prompt_text = summary_value.get("promptText")
    response_schema = summary_value.get("responseSchema")
    if not isinstance(version, str) or not version:
        raise RuntimeError("Summary configuration is missing version.")
    if not isinstance(prompt_text, str) or not prompt_text:
        raise RuntimeError("Summary configuration is missing promptText.")
    if not isinstance(response_schema, dict):
        raise RuntimeError("Summary configuration is missing responseSchema.")

    generation_config: GenerationConfig = {"defaultModel": default_model}
    summary_config: SummaryConfig = {
        "version": version,
        "promptText": prompt_text,
        "responseSchema": response_schema,
    }
    return generation_config, summary_config


def load_fixed_dataset(
    path: str | Path,
) -> tuple[DatasetManifest, list[DatasetPaper]]:
    dataset_value = load_json_object(path, label="Dataset")
    papers = validate_dataset(dataset_value)
    dataset_id = dataset_value.get("id")

    if not isinstance(dataset_id, str) or not dataset_id:
        raise RuntimeError("Evaluation dataset is missing id.")

    return cast(DatasetManifest, dataset_value), cast(list[DatasetPaper], papers)


def get_supabase_client():
    try:
        from supabase import create_client
    except ImportError as error:
        raise RuntimeError(
            "Missing dependency: supabase. Install evals/requirements.txt."
        ) from error

    supabase_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY") or os.getenv(
        "SUPABASE_SECRET_KEY"
    )

    if not supabase_key:
        raise RuntimeError(
            "Missing required environment variable: SUPABASE_SERVICE_ROLE_KEY"
        )

    return create_client(require_env("NEXT_PUBLIC_SUPABASE_URL"), supabase_key)


def select_generation_runs(
    rows: list[GenerationRun],
    limit: int,
    latest_per_paper: bool = False,
) -> list[GenerationRun]:
    if not latest_per_paper:
        return rows[:limit]

    latest_by_paper: dict[str, GenerationRun] = {}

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
    *,
    supabase_client=None,
    now: datetime | None = None,
) -> list[GenerationRun]:
    client = supabase_client or get_supabase_client()
    current_time = now or datetime.now(timezone.utc)
    since = current_time - timedelta(days=since_days)
    response = (
        client.table("paper_generation_runs")
        .select(
            "id, paper_id, arxiv_id, model, prompt_version, prompt_text, output, "
            "latency_ms, created_at, "
            "paper:papers(id, title, rating, processing_model)"
        )
        .eq("status", "completed")
        .gte("created_at", since.isoformat())
        .order("created_at", desc=True)
        .limit(limit * 5 if latest_per_paper else limit)
        .execute()
    )
    rows = cast(list[GenerationRun], response.data or [])

    return select_generation_runs(rows, limit, latest_per_paper=latest_per_paper)
