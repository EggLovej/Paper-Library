import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import net from "node:net";
import test from "node:test";

import { signRatingAction } from "../lib/rating-action-tokens.ts";

const READY_TIMEOUT_MS = 30_000;
const nextCliPath = fileURLToPath(
  new URL("../node_modules/next/dist/bin/next", import.meta.url),
);

async function getFreePort() {
  const server = net.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  const address = server.address();
  assert(address && typeof address === "object");
  const { port } = address;

  server.close();
  await once(server, "close");

  return port;
}

async function waitForServer(baseUrl, child) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < READY_TIMEOUT_MS) {
    assert.equal(child.exitCode, null, "Next production server exited early");

    try {
      const response = await fetch(`${baseUrl}/api/auth/session`);

      if (response.ok) {
        return;
      }
    } catch {
      // Keep polling until Next is ready.
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error("Timed out waiting for the Next production server.");
}

async function startTestServer() {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(
    process.execPath,
    [nextCliPath, "start", "--hostname", "127.0.0.1", "--port", String(port)],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        ADMIN_PASSWORD: "test-password",
        ADMIN_SESSION_SECRET: "test-session-secret",
        APP_BASE_URL: baseUrl,
        EMAIL_INGEST_SECRET: "test-ingest-secret",
        EMAIL_ACTION_SECRET: "test-email-action-secret",
        EXTENSION_API_SECRET: "test-extension-secret",
        NEXT_PUBLIC_SUPABASE_URL: "",
        SUPABASE_SERVICE_ROLE_KEY: "",
        SUPABASE_SECRET_KEY: "",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    output += chunk.toString();
  });

  try {
    await waitForServer(baseUrl, child);
  } catch (error) {
    child.kill("SIGTERM");
    throw new Error(`${error.message}\n\nServer output:\n${output}`);
  }

  return {
    baseUrl,
    async close() {
      if (child.exitCode !== null) {
        return;
      }

      child.kill("SIGTERM");

      try {
        await Promise.race([
          once(child, "exit"),
          new Promise((resolve) => setTimeout(resolve, 5_000)),
        ]);
      } finally {
        if (child.exitCode === null) {
          child.kill("SIGKILL");
        }
      }
    },
  };
}

test("API routes enforce auth boundaries and return JSON", async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());

  const sessionResponse = await fetch(`${server.baseUrl}/api/auth/session`);
  assert.equal(sessionResponse.status, 200);
  assert.deepEqual(await sessionResponse.json(), { isAdmin: false });

  const unauthenticatedPost = await fetch(`${server.baseUrl}/api/papers`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: server.baseUrl,
    },
    body: JSON.stringify({ url: "https://arxiv.org/abs/2401.00001" }),
  });
  assert.equal(unauthenticatedPost.status, 401);
  assert.match((await unauthenticatedPost.json()).error, /Admin login required/i);

  const unauthenticatedActivity = await fetch(`${server.baseUrl}/api/activity`);
  assert.equal(unauthenticatedActivity.status, 401);

  const badLogin = await fetch(`${server.baseUrl}/api/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "https://example.com",
    },
    body: JSON.stringify({ password: "test-password" }),
  });
  assert.equal(badLogin.status, 403);
  assert.match((await badLogin.json()).error, /Untrusted request origin/i);

  const loginResponse = await fetch(`${server.baseUrl}/api/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: server.baseUrl,
    },
    body: JSON.stringify({ password: "test-password" }),
  });
  assert.equal(loginResponse.status, 200);
  assert.equal((await loginResponse.json()).isAdmin, true);

  const cookie = loginResponse.headers.get("set-cookie");
  assert(cookie, "login should set an admin cookie");

  const authenticatedSession = await fetch(`${server.baseUrl}/api/auth/session`, {
    headers: { Cookie: cookie },
  });
  assert.deepEqual(await authenticatedSession.json(), { isAdmin: true });

  const authenticatedActivity = await fetch(`${server.baseUrl}/api/activity`, {
    headers: { Cookie: cookie },
  });
  assert.equal(authenticatedActivity.status, 503);
  assert.deepEqual(await authenticatedActivity.json(), {
    error: "Service unavailable.",
    code: "SERVICE_UNAVAILABLE",
  });

  const resendReport = await fetch(
    `${server.baseUrl}/api/papers/test-paper/report-email/resend`,
    {
      method: "POST",
      headers: {
        Cookie: cookie,
        Origin: server.baseUrl,
      },
    },
  );
  assert.equal(resendReport.status, 503);
  assert.deepEqual(await resendReport.json(), {
    error: "Service unavailable.",
    code: "SERVICE_UNAVAILABLE",
  });
});

test("configured API routes fail clearly when Supabase is missing", async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());

  const papersResponse = await fetch(`${server.baseUrl}/api/papers`);
  assert.equal(papersResponse.status, 503);
  assert.deepEqual(await papersResponse.json(), {
    error: "Service unavailable.",
    code: "SERVICE_UNAVAILABLE",
  });

  const projectsResponse = await fetch(`${server.baseUrl}/api/projects`);
  assert.equal(projectsResponse.status, 503);
  assert.deepEqual(await projectsResponse.json(), {
    error: "Service unavailable.",
    code: "SERVICE_UNAVAILABLE",
  });

  const unauthenticatedProjectPost = await fetch(`${server.baseUrl}/api/projects`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: server.baseUrl,
    },
    body: JSON.stringify({ paperId: "paper-id", ideaText: "Build something" }),
  });
  assert.equal(unauthenticatedProjectPost.status, 401);

  const ingestUnauthorized = await fetch(
    `${server.baseUrl}/api/ingest/scholar-email`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messageId: "test", body: "empty" }),
    },
  );
  assert.equal(ingestUnauthorized.status, 401);

  const ingestMissingSupabase = await fetch(
    `${server.baseUrl}/api/ingest/scholar-email`,
    {
      method: "POST",
      headers: {
        Authorization: "Bearer test-ingest-secret",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ messageId: "test", body: "empty" }),
    },
  );
  assert.equal(ingestMissingSupabase.status, 503);
  assert.deepEqual(await ingestMissingSupabase.json(), {
    error: "Service unavailable.",
    code: "SERVICE_UNAVAILABLE",
  });

  const extensionPreflight = await fetch(
    `${server.baseUrl}/api/extension/papers`,
    {
      method: "OPTIONS",
      headers: {
        Origin: "chrome-extension://test-extension",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "authorization,content-type",
      },
    },
  );
  assert.equal(extensionPreflight.status, 204);
  assert.equal(
    extensionPreflight.headers.get("access-control-allow-origin"),
    "chrome-extension://test-extension",
  );

  const extensionUnauthorized = await fetch(
    `${server.baseUrl}/api/extension/papers`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "chrome-extension://test-extension",
      },
      body: JSON.stringify({ url: "https://arxiv.org/pdf/2401.00001" }),
    },
  );
  assert.equal(extensionUnauthorized.status, 401);

  const extensionMissingSupabase = await fetch(
    `${server.baseUrl}/api/extension/papers`,
    {
      method: "POST",
      headers: {
        Authorization: "Bearer test-extension-secret",
        "Content-Type": "application/json",
        Origin: "chrome-extension://test-extension",
      },
      body: JSON.stringify({
        url: "https://arxiv.org/pdf/2401.00001",
        rating: "interested",
      }),
    },
  );
  assert.equal(extensionMissingSupabase.status, 503);
  assert.deepEqual(await extensionMissingSupabase.json(), {
    error: "Service unavailable.",
    code: "SERVICE_UNAVAILABLE",
  });

  const previousActionSecret = process.env.EMAIL_ACTION_SECRET;
  process.env.EMAIL_ACTION_SECRET = "test-email-action-secret";
  const ratingToken = signRatingAction(
    "12000000-0000-0000-0000-000000000099",
    "interested",
  );

  if (previousActionSecret === undefined) {
    delete process.env.EMAIL_ACTION_SECRET;
  } else {
    process.env.EMAIL_ACTION_SECRET = previousActionSecret;
  }

  const ratingUrl = `${server.baseUrl}/api/papers/12000000-0000-0000-0000-000000000099/rate?rating=interested&token=${encodeURIComponent(ratingToken)}`;
  const scannerGet = await fetch(ratingUrl);
  assert.equal(scannerGet.status, 200);
  assert.match(await scannerGet.text(), /Confirm Save/i);

  const confirmationPost = await fetch(
    `${server.baseUrl}/api/papers/12000000-0000-0000-0000-000000000099/rate`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        rating: "interested",
        token: ratingToken,
      }),
    },
  );
  assert.equal(confirmationPost.status, 503);
  assert.match(await confirmationPost.text(), /Service unavailable/i);
});

test("signed email rating route records an email-link audit event", async () => {
  const routeSource = await readFile(
    "app/api/papers/[id]/rate/route.ts",
    "utf8",
  );

  assert.match(routeSource, /logAdminAuditEvent/);
  assert.match(routeSource, /action:\s*"paper_rating_updated"/);
  assert.match(routeSource, /resourceType:\s*"paper"/);
  assert.match(routeSource, /source:\s*"email_link"/);
});

test("paper processing records versioned generation runs best-effort", async () => {
  const processingSource = await readFile("lib/paper-processing.ts", "utf8");
  const promptSource = await readFile("lib/paper-summary-prompt.ts", "utf8");
  const promptConfig = JSON.parse(
    await readFile("config/paper-summary.json", "utf8"),
  );
  const generationRunSource = await readFile(
    "lib/paper-generation-runs.ts",
    "utf8",
  );

  assert.equal(promptConfig.version, "summary-v1");
  assert.match(promptSource, /summaryConfig\.version/);
  assert.match(processingSource, /recordPaperGenerationRun/);
  assert.match(processingSource, /status:\s*"completed"/);
  assert.match(processingSource, /status:\s*"failed"/);
  assert.match(processingSource, /promptVersion:\s*PAPER_SUMMARY_PROMPT_VERSION/);
  assert.match(processingSource, /model\s*=\s*getGeminiModel\(\)/);
  assert.match(generationRunSource, /console\.warn/);
  assert.match(generationRunSource, /runId:\s*data\.id/);
});
