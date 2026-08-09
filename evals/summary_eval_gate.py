from __future__ import annotations

from pathlib import Path
from typing import Any, cast

from evals.summary_eval_contracts import GateResult, ThresholdConfig
from evals.summary_eval_core import evaluate_thresholds
from evals.summary_eval_sources import load_json_object


def load_threshold_config(path: str | Path) -> ThresholdConfig:
    value = load_json_object(path, label="Threshold configuration")
    version = value.get("version")
    minimums = value.get("minimums")
    maximums = value.get("maximums")

    if not isinstance(version, str) or not version:
        raise RuntimeError("Threshold configuration is missing version.")
    for name, thresholds in [("minimums", minimums), ("maximums", maximums)]:
        if not isinstance(thresholds, dict) or not all(
            isinstance(metric, str)
            and isinstance(bound, (int, float))
            and not isinstance(bound, bool)
            for metric, bound in thresholds.items()
        ):
            raise RuntimeError(f"Threshold configuration has invalid {name}.")

    return cast(ThresholdConfig, value)


def evaluate_gate(
    metrics: dict[str, float],
    threshold_config: ThresholdConfig,
    thresholds_path: str | Path,
) -> GateResult:
    threshold_result = evaluate_thresholds(
        metrics,
        cast(dict[str, Any], threshold_config),
    )
    return {
        "passed": threshold_result.passed,
        "violations": threshold_result.violations,
        "threshold_version": threshold_config.get("version"),
        "thresholds_path": str(thresholds_path),
    }
