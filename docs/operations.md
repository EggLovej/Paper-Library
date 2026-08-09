# Processing recovery runbook

ArXiv Sieve keeps paper and processing-job transitions inside database
functions. Retrying an ambiguous submission, retry, or reprocess request returns
the existing active job, so an operator should retry the same request before
attempting any manual repair.

## Report-email delivery

Email is the one processing side effect that cannot share the database
transaction. Each processing job therefore owns one
`paper_report_deliveries` row and the stable provider key
`paper-report/<job-id>`. Resend accepts that value through its
[`Idempotency-Key` header](https://resend.com/docs/dashboard/emails/idempotency-keys).

Delivery states have these meanings:

- `sent` or `skipped`: final; the queue never sends again for that job.
- `failed`: Resend returned a definite rejection; the queue does not retry it.
- `unknown`: the connection failed after delivery may have begun. The queue
  deliberately does not retry because avoiding a duplicate is safer than an
  automatic second email.
- `sending`: a worker stopped before it could record the outcome. A replacement
  worker changes this to `unknown` and completes the paper without sending.

For `unknown`, search Resend by the stored `idempotency_key` and recipient. Then
reconcile the database using the service role:

```sql
select job_id, paper_id, idempotency_key, status, provider_email_id, error
from public.paper_report_deliveries
where job_id = '<job-id>';

-- Use this only after Resend confirms that it accepted the email.
select public.reconcile_paper_report_delivery(
  '<job-id>',
  'sent',
  '<resend-email-id>',
  null
);

-- Use this only after Resend confirms that it did not accept the email.
select public.reconcile_paper_report_delivery(
  '<job-id>',
  'failed',
  null,
  'Confirmed absent at Resend; safe for curator resend.'
);
```

After a confirmed `failed` reconciliation, the curator may use **Resend report**
once. Never use that control while provider status is still uncertain.

## Database-side failures

Submission and queue functions are transactional. If paper or job persistence
fails, neither half is committed. Retry the original HTTP request; do not insert
a job or change `processing_status` manually.

Retryable and terminal worker failures also update the job and paper in one
transaction. If the UI appears inconsistent, first rerun the read request and
inspect the latest job. Treat a persistent mismatch as schema drift or an
out-of-band write, not as a normal queue state.

## Email rating-action tokens

Verdict links are signed only with `EMAIL_ACTION_SECRET`; never reuse the admin,
cron, ingest, extension, or Supabase credentials. Generate at least 32 random
bytes for this secret.

Tokens expire seven days after the report is rendered. Following the GET link is
non-mutating and only displays a confirmation. The confirmation POST consumes
the token nonce and updates the paper in one transaction. A consumed nonce
cannot be replayed, even if the requested rating is the same.

Rotating `EMAIL_ACTION_SECRET` immediately invalidates every outstanding email
link. There is intentionally no fallback/overlap key: announce a rotation if
recent reports are likely to be used, replace the secret, redeploy, and send a
fresh report where needed. Consumed and expired nonce records may be retained
for audit history or removed later according to the project's data-retention
policy.
