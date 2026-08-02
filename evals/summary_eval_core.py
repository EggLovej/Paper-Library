from __future__ import annotations

import json
import re
from dataclasses import dataclass
from statistics import mean
from typing import Any


REQUIRED_OUTPUT_FIELDS = [
    "title",
    "authors",
    "abstract",
    "overview",
    "overview_easy",
    "overview_caveman",
    "main_contributions",
    "main_contributions_easy",
    "main_contributions_caveman",
    "prior_work_delta",
    "prior_work_delta_easy",
    "prior_work_delta_caveman",
    "project_ideas",
]

SCORE_FIELDS = [
    "faithfulness",
    "overview_quality",
    "contribution_quality",
    "prior_work_delta_quality",
    "project_idea_usefulness",
    "overall_quality",
]

FLAG_FIELDS = [
    "hallucination_risk",
    "too_generic",
    "missing_core_contribution",
]


@dataclass(frozen=True)
class DeterministicCheckResult:
    checks: dict[str, bool]
    passed: bool


@dataclass(frozen=True)
class RegressionCheckResult:
    passed: bool
    violations: list[str]


def strip_json_fences(text: str) -> str:
    cleaned = text.strip()

    if cleaned.startswith("```json"):
        cleaned = cleaned.removeprefix("```json").strip()
    elif cleaned.startswith("```"):
        cleaned = cleaned.removeprefix("```").strip()

    if cleaned.endswith("```"):
        cleaned = cleaned.removesuffix("```").strip()

    return cleaned


def normalize_output(output: Any) -> dict[str, Any]:
    if not isinstance(output, dict):
        raise ValueError("Generation output must be a JSON object.")

    return output


def is_non_empty_string(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip())


def deterministic_checks(output: Any) -> DeterministicCheckResult:
    generation = normalize_output(output)
    project_ideas = generation.get("project_ideas")
    authors = generation.get("authors")
    checks = {
        "required_fields_present": all(
            field in generation for field in REQUIRED_OUTPUT_FIELDS
        ),
        "project_ideas_count_valid": isinstance(project_ideas, list)
        and 1 <= len(project_ideas) <= 2,
        "project_ideas_non_empty": isinstance(project_ideas, list)
        and all(is_non_empty_string(idea) for idea in project_ideas),
        "authors_valid": isinstance(authors, list)
        and len(authors) > 0
        and all(is_non_empty_string(author) for author in authors),
        "normal_sections_present": all(
            is_non_empty_string(generation.get(field))
            for field in ["overview", "main_contributions", "prior_work_delta"]
        ),
        "easy_overview_present": is_non_empty_string(
            generation.get("overview_easy")
        ),
        "caveman_overview_present": is_non_empty_string(
            generation.get("overview_caveman")
        ),
        "easy_differs_from_normal": generation.get("overview_easy")
        != generation.get("overview"),
        "caveman_differs_from_normal": generation.get("overview_caveman")
        != generation.get("overview"),
        "variants_are_distinct": len(
            {
                generation.get("overview"),
                generation.get("overview_easy"),
                generation.get("overview_caveman"),
            }
        )
        == 3,
    }

    return DeterministicCheckResult(
        checks=checks,
        passed=all(checks.values()),
    )


def parse_judge_response(text: str) -> dict[str, Any]:
    try:
        parsed = json.loads(strip_json_fences(text))
    except json.JSONDecodeError as error:
        raise ValueError(f"Judge returned invalid JSON: {error}") from error

    if not isinstance(parsed, dict):
        raise ValueError("Judge response must be a JSON object.")

    scores = parsed.get("scores")
    rationales = parsed.get("rationales")
    flags = parsed.get("flags", {})

    if not isinstance(scores, dict):
        raise ValueError("Judge response must include a scores object.")

    normalized_scores: dict[str, float] = {}
    for field in SCORE_FIELDS:
        value = scores.get(field)
        if not isinstance(value, (int, float)) or not 1 <= float(value) <= 5:
            raise ValueError(f"Judge score {field} must be a number from 1 to 5.")
        normalized_scores[field] = float(value)

    if rationales is not None and not isinstance(rationales, dict):
        raise ValueError("Judge rationales must be an object when provided.")

    if flags is not None and not isinstance(flags, dict):
        raise ValueError("Judge flags must be an object when provided.")

    return {
        "scores": normalized_scores,
        "rationales": rationales or {},
        "flags": {
            field: bool((flags or {}).get(field, False))
            for field in FLAG_FIELDS
        },
    }


def aggregate_results(rows: list[dict[str, Any]]) -> dict[str, float]:
    evaluated_rows = [row for row in rows if row.get("eval_status") == "completed"]
    metrics: dict[str, float] = {
        "papers_total": float(len(rows)),
        "papers_evaluated": float(len(evaluated_rows)),
        "papers_failed": float(len(rows) - len(evaluated_rows)),
    }

    if not evaluated_rows:
        return metrics

    for field in SCORE_FIELDS:
        metrics[f"avg_{field}"] = mean(
            float(row["scores"][field]) for row in evaluated_rows
        )

    for field in FLAG_FIELDS:
        metrics[f"flag_rate_{field}"] = mean(
            1.0 if row["flags"].get(field) else 0.0 for row in evaluated_rows
        )

    metrics["deterministic_pass_rate"] = mean(
        1.0 if row.get("deterministic_passed") else 0.0 for row in evaluated_rows
    )

    return metrics


def validate_dataset(dataset: Any) -> list[dict[str, Any]]:
    if not isinstance(dataset, dict):
        raise ValueError("Evaluation dataset must be a JSON object.")

    papers = dataset.get("papers")

    if not isinstance(papers, list) or len(papers) < 5:
        raise ValueError("Evaluation dataset must contain at least five papers.")

    seen_ids: set[str] = set()

    for paper in papers:
        if not isinstance(paper, dict):
            raise ValueError("Every evaluation paper must be a JSON object.")

        arxiv_id = paper.get("arxiv_id")
        if not isinstance(arxiv_id, str) or not re.fullmatch(
            r"\d{4}\.\d{4,5}", arxiv_id
        ):
            raise ValueError(f"Invalid evaluation arXiv ID: {arxiv_id!r}")
        if arxiv_id in seen_ids:
            raise ValueError(f"Duplicate evaluation arXiv ID: {arxiv_id}")
        if not is_non_empty_string(paper.get("title")):
            raise ValueError(f"Evaluation paper {arxiv_id} needs a title.")
        if not isinstance(paper.get("tags"), list) or not paper["tags"]:
            raise ValueError(f"Evaluation paper {arxiv_id} needs selection tags.")

        forbidden_label_fields = {
            "rating",
            "expected_rating",
            "expected_quality",
            "quality_label",
        }
        if forbidden_label_fields.intersection(paper):
            raise ValueError(
                f"Evaluation paper {arxiv_id} contains a forbidden rating or quality label."
            )

        seen_ids.add(arxiv_id)

    return papers


def evaluate_thresholds(
    metrics: dict[str, float], thresholds: Any
) -> RegressionCheckResult:
    if not isinstance(thresholds, dict):
        raise ValueError("Threshold configuration must be a JSON object.")

    violations: list[str] = []

    for metric, minimum in thresholds.get("minimums", {}).items():
        observed = metrics.get(metric)
        if observed is None:
            violations.append(f"Missing required metric: {metric}")
        elif float(observed) < float(minimum):
            violations.append(
                f"{metric}={float(observed):.3f} is below minimum {float(minimum):.3f}"
            )

    for metric, maximum in thresholds.get("maximums", {}).items():
        observed = metrics.get(metric)
        if observed is None:
            violations.append(f"Missing required metric: {metric}")
        elif float(observed) > float(maximum):
            violations.append(
                f"{metric}={float(observed):.3f} exceeds maximum {float(maximum):.3f}"
            )

    return RegressionCheckResult(passed=not violations, violations=violations)


def build_judge_prompt(generation_run: dict[str, Any]) -> str:
    output = generation_run.get("output") or {}

    return (
        "You are evaluating an LLM-generated summary of an arXiv research paper. "
        "Use the attached PDF as the sole source of truth. Do not reward summaries "
        "for making the paper sound interesting; only evaluate summary quality. "
        "Any curator paper rating is interest context, not a quality label, and must "
        "not affect any score.\n\n"
        "Score 5 only when the field is specific, complete, and directly supported. "
        "Score 3 when it is broadly correct but generic, incomplete, or weakly "
        "distinguishes this paper. Score 1 when it is materially wrong, fabricated, "
        "or misses the paper's core point. Treat caveats and evidence strength as part "
        "of faithfulness. Project ideas should be plausible consequences of the paper, "
        "not claims that the paper itself makes.\n\n"
        "Return only JSON with this shape:\n"
        "{\n"
        '  "scores": {\n'
        '    "faithfulness": 1-5,\n'
        '    "overview_quality": 1-5,\n'
        '    "contribution_quality": 1-5,\n'
        '    "prior_work_delta_quality": 1-5,\n'
        '    "project_idea_usefulness": 1-5,\n'
        '    "overall_quality": 1-5\n'
        "  },\n"
        '  "rationales": {"field": "short reason"},\n'
        '  "flags": {\n'
        '    "hallucination_risk": boolean,\n'
        '    "too_generic": boolean,\n'
        '    "missing_core_contribution": boolean\n'
        "  }\n"
        "}\n\n"
        f"Production prompt version: {generation_run.get('prompt_version')}\n"
        f"Production model: {generation_run.get('model')}\n"
        f"Generated output JSON:\n{json.dumps(output, indent=2, sort_keys=True)}"
    )
