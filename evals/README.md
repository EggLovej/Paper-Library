# Summary-quality gate

The fixed `summary-quality-v1` corpus is the release gate for production prompt
or model changes. Its five papers cover different summary failure modes while
remaining small enough for a pull-request check.

Paper ratings are curator-interest context only. They are never expected labels,
never enter the judge prompt, and never contribute to pass/fail metrics. The PDF
is the judge's source of truth.

## Change protocol

When changing `config/paper-summary.json`, `config/paper-generation.json`, or the
generation path:

1. Bump the prompt version when prompt text or response semantics change.
2. Run `npm run eval:summary` with `GEMINI_API_KEY` configured.
3. Inspect per-paper rationales and flags in `artifacts/summary-eval.json`.
4. Do not weaken a threshold merely to land a change. Document a justified
   threshold or corpus revision in the same pull request.

The GitHub workflow runs this command automatically when prompt/model/evaluator
files change. The default judge is Gemini 3.5 Flash, intentionally different
from the production Gemini 2.5 Flash model. The aggregate baseline in
`baselines/summary_quality_v1.json` records the first passing run without
committing generated paper text. MLflow logging is optional and remains outside
the production request path.

## What this gate can and cannot establish

This is a small regression signal, not a statistically representative quality
benchmark. Five deliberately varied papers can catch obvious prompt regressions,
but they do not cover every discipline, paper format, writing style, or failure
mode. Aggregate scores can also hide a serious error on one paper, so review the
per-paper rationales and flags whenever the gate changes materially.

The judge is another language model. Temperature zero reduces sampling variance
but does not make hosted-model output perfectly reproducible, and judge behavior
can drift behind a stable model name. Using a different Gemini model for judging
reduces direct self-grading, but the candidate and judge still share a model
family and may share blind spots. A passing result therefore supports the narrow
claim that no tested regression crossed the configured thresholds. It is not
evidence that summaries are universally faithful or preferred by readers.

## Human calibration protocol

Add human-reviewed calibration data before treating score changes as evidence
of better summary quality or before materially changing the rubric or thresholds:

1. Freeze the candidate outputs and record their artifact schema, dataset,
   prompt, generation model, and evaluator versions. Reviewers must not see the
   LLM judge's scores before submitting their own ratings.
2. Have reviewers read the source PDF and score the same six 1–5 dimensions and
   three boolean flags used by the judge. For threshold-changing decisions, use
   two independent reviewers when feasible; adjudicate score disagreements over
   one point and record the reason, rather than silently averaging them away.
3. Store the result as `evals/calibration/<dataset-id>.json` with a documented
   `schemaVersion`, anonymized reviewer aliases, rubric version, per-paper raw
   reviews, adjudicated values, and review date. Do not commit reviewer secrets
   or generated paper text that should remain private.
4. Compare the judge with adjudicated values using per-dimension mean absolute
   error and within-one-point agreement, plus precision/recall for boolean flags.
   Inspect disagreements paper by paper. Human labels remain authoritative; do
   not rewrite them to match the judge.
5. Add or update compatibility tests whenever the calibration or result artifact
   schema changes. Bump the rubric or dataset version when semantics or corpus
   membership changes, and explain threshold changes in the same pull request.

Until such a calibration set exists, the baseline is operational regression
evidence only and should be described that way in project claims.

## Runner architecture and result compatibility

The CLI delegates fixed-corpus loading/generation, recent-run loading, judge
execution, gate evaluation, artifact I/O, and MLflow reporting to separate
modules. Their external boundaries are injectable, so the orchestration suite
runs without Supabase, Gemini, arXiv, or MLflow network access:

```bash
npm run test:eval
```

New results declare `artifact_schema_version: summary-eval-result-v2`.
Unversioned artifacts produced by the earlier runner are read as
`summary-eval-result-v1` for candidate reuse. Unknown future schemas fail with a
clear compatibility error instead of being interpreted optimistically.

To inspect recent production generations instead of running the fixed gate:

```bash
python3 evals/run_summary_eval.py --recent-runs --limit 20 --log-mlflow
```
