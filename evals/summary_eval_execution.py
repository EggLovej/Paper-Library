from __future__ import annotations

import hashlib
import json
import os
from datetime import datetime, timezone
from typing import Any, Callable
from urllib.request import urlopen

from evals.summary_eval_contracts import (
    DatasetPaper,
    EvaluationRow,
    GenerationRun,
    SummaryConfig,
)
from evals.summary_eval_core import (
    build_judge_prompt,
    deterministic_checks,
    parse_judge_response,
    strip_json_fences,
)


PdfLoader = Callable[[str], bytes]
CandidateGenerator = Callable[[Any, str, bytes, SummaryConfig], dict[str, Any]]
Judge = Callable[[Any, str, GenerationRun, bytes], dict[str, Any]]
RunEvaluator = Callable[..., EvaluationRow]


def require_env(name: str) -> str:
    value = os.getenv(name)

    if not value:
        raise RuntimeError(f"Missing required environment variable: {name}")

    return value


def get_genai_client():
    try:
        from google import genai
    except ImportError as error:
        raise RuntimeError(
            "Missing dependency: google-genai. Install evals/requirements.txt."
        ) from error

    return genai.Client(api_key=require_env("GEMINI_API_KEY"))


def prompt_fingerprint(prompt_text: str) -> str:
    return hashlib.sha256(prompt_text.encode("utf-8")).hexdigest()


def fetch_arxiv_pdf(arxiv_id: str) -> bytes:
    with urlopen(f"https://arxiv.org/pdf/{arxiv_id}", timeout=45) as response:
        if response.status != 200:
            raise RuntimeError(f"Could not fetch arXiv PDF ({response.status}).")
        return response.read()


def generate_candidate_summary(
    client: Any,
    model: str,
    pdf_bytes: bytes,
    summary_config: SummaryConfig,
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
        raise RuntimeError(
            f"Candidate generation returned invalid JSON: {error}"
        ) from error

    if not isinstance(output, dict):
        raise RuntimeError("Candidate generation must return a JSON object.")

    return output


def judge_generation(
    client: Any,
    model: str,
    generation_run: GenerationRun,
    pdf_bytes: bytes,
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
            build_judge_prompt(generation_run),
        ],
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            temperature=0,
        ),
    )

    return parse_judge_response(response.text or "")


def _base_evaluation_row(generation_run: GenerationRun) -> EvaluationRow:
    paper = generation_run.get("paper") or {}
    return {
        "paper_id": generation_run.get("paper_id"),
        "arxiv_id": generation_run.get("arxiv_id", ""),
        "title": paper.get("title"),
        "paper_rating_context": paper.get("rating"),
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


def evaluate_generation_run(
    client: Any,
    judge_model: str,
    generation_run: GenerationRun,
    pdf_bytes: bytes | None = None,
    *,
    pdf_loader: PdfLoader = fetch_arxiv_pdf,
    judge: Judge = judge_generation,
) -> EvaluationRow:
    base_row = _base_evaluation_row(generation_run)

    try:
        deterministic = deterministic_checks(generation_run.get("output"))
        source_pdf = pdf_bytes or pdf_loader(generation_run["arxiv_id"])
        judged = judge(client, judge_model, generation_run, source_pdf)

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
    client: Any,
    generation_model: str,
    judge_model: str,
    dataset_id: str,
    paper: DatasetPaper,
    summary_config: SummaryConfig,
    *,
    pdf_loader: PdfLoader = fetch_arxiv_pdf,
    candidate_generator: CandidateGenerator = generate_candidate_summary,
    row_evaluator: RunEvaluator = evaluate_generation_run,
    now: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
) -> EvaluationRow:
    started_at = now()
    base_run: GenerationRun = {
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
        pdf_bytes = pdf_loader(paper["arxiv_id"])
        generation_started_at = now()
        output = candidate_generator(
            client,
            generation_model,
            pdf_bytes,
            summary_config,
        )
        generation_latency_ms = int(
            (now() - generation_started_at).total_seconds() * 1000
        )
        return row_evaluator(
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
            **_base_evaluation_row(base_run),
            "eval_status": "failed",
            "error": str(error),
        }


def evaluate_reused_candidate(
    client: Any,
    judge_model: str,
    dataset_id: str,
    paper: DatasetPaper,
    summary_config: SummaryConfig,
    candidate: EvaluationRow,
    *,
    pdf_loader: PdfLoader = fetch_arxiv_pdf,
    row_evaluator: RunEvaluator = evaluate_generation_run,
) -> EvaluationRow:
    output = candidate.get("generation_output")

    if not isinstance(output, dict):
        return {
            **candidate,
            "eval_status": "failed",
            "error": "Reusable candidate is missing generation_output.",
        }

    generation_run: GenerationRun = {
        "id": candidate.get("generation_run_id")
        or f"candidate:{dataset_id}:{paper['arxiv_id']}",
        "paper_id": None,
        "arxiv_id": paper["arxiv_id"],
        "model": candidate.get("generation_model") or "unknown",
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
        return row_evaluator(
            client,
            judge_model,
            generation_run,
            pdf_bytes=pdf_loader(paper["arxiv_id"]),
        )
    except Exception as error:
        return {
            **candidate,
            "eval_status": "failed",
            "error": str(error),
        }
