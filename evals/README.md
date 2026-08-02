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

To inspect recent production generations instead of running the fixed gate:

```bash
python3 evals/run_summary_eval.py --recent-runs --limit 20 --log-mlflow
```
