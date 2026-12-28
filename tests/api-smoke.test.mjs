import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import net from "node:net";
import test from "node:test";
import { fileURLToPath } from "node:url";

const READY_TIMEOUT_MS = 30_000;

// Started directly rather than through `npm run start`: npm puts a shell in
// between, and on Linux the stop signal then never reaches the server.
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
        CRON_SECRET: "test-cron-secret",
        EXTENSION_API_SECRET: "test-extension-secret",
        NEXT_PUBLIC_SUPABASE_URL: "",
        SUPABASE_SERVICE_ROLE_KEY: "",
        SUPABASE_SECRET_KEY: "",
        // One model with a key and one without, whatever the machine has.
        ANALYSIS_PROVIDER: "claude",
        ANTHROPIC_API_KEY: "",
        CLAUDE_MODEL: "",
        GEMINI_API_KEY: "test-gemini-key",
        GEMINI_MODEL: "",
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

  // An output pipe that stays open keeps this test file from ever exiting,
  // so the pipes are closed here whatever became of the server.
  function releaseOutput() {
    child.stdout.destroy();
    child.stderr.destroy();
  }

  try {
    await waitForServer(baseUrl, child);
  } catch (error) {
    child.kill("SIGKILL");
    releaseOutput();
    throw new Error(`${error.message}\n\nServer output:\n${output}`);
  }

  return {
    baseUrl,
    async close() {
      try {
        if (child.exitCode !== null || child.signalCode !== null) {
          return;
        }

        let timer;
        const exited = once(child, "exit");
        child.kill("SIGTERM");

        await Promise.race([
          exited,
          new Promise((resolve) => {
            timer = setTimeout(resolve, 5_000);
          }),
        ]);
        clearTimeout(timer);

        if (child.exitCode === null && child.signalCode === null) {
          child.kill("SIGKILL");
        }
      } finally {
        releaseOutput();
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

  // The interest profile is private in both directions.
  const unauthenticatedProfile = await fetch(`${server.baseUrl}/api/profile`);
  assert.equal(unauthenticatedProfile.status, 401);

  const unauthenticatedProfileSave = await fetch(`${server.baseUrl}/api/profile`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Origin: server.baseUrl,
    },
    body: JSON.stringify({ statement: "I follow retrieval." }),
  });
  assert.equal(unauthenticatedProfileSave.status, 401);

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

  const emptyProfile = await fetch(`${server.baseUrl}/api/profile`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookie,
      Origin: server.baseUrl,
    },
    body: JSON.stringify({ statement: "   " }),
  });
  assert.equal(emptyProfile.status, 400);

  const savedProfile = await fetch(`${server.baseUrl}/api/profile`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookie,
      Origin: server.baseUrl,
    },
    body: JSON.stringify({ statement: "I follow retrieval." }),
  });
  assert.equal(savedProfile.status, 500);
  assert.match((await savedProfile.json()).error, /Supabase is not configured/i);
});

test("configured API routes fail clearly when Supabase is missing", async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());

  const papersResponse = await fetch(`${server.baseUrl}/api/papers`);
  assert.equal(papersResponse.status, 500);
  assert.match((await papersResponse.json()).error, /Supabase is not configured/i);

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
  assert.equal(ingestMissingSupabase.status, 500);
  assert.match(
    (await ingestMissingSupabase.json()).error,
    /Supabase is not configured/i,
  );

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
  assert.equal(extensionMissingSupabase.status, 500);
  assert.match(
    (await extensionMissingSupabase.json()).error,
    /Supabase is not configured/i,
  );
});

test("a rating link from an old report email changes nothing and says where rating went", async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());

  const link = await fetch(
    `${server.baseUrl}/api/papers/11111111-2222-4333-8444-555555555555/rate?rating=interested&token=old`,
  );
  const page = await link.text();

  assert.equal(link.status, 410);
  assert.match(link.headers.get("content-type"), /text\/html/);
  assert.match(page, /Rating has moved to Telegram/);
  assert.match(page, /<a href="\/"[^>]*>Open the library<\/a>/);

  const posted = await fetch(`${server.baseUrl}/api/papers/anything/rate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rating: "interested", token: "old" }),
  });

  assert.equal(posted.status, 410);
  assert.match((await posted.json()).error, /no longer available/i);
});

test("the job runner answers only its secret", async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());

  const anonymous = await fetch(`${server.baseUrl}/api/jobs/process`, {
    method: "POST",
  });
  assert.equal(anonymous.status, 401);

  const wrongSecret = await fetch(`${server.baseUrl}/api/jobs/process`, {
    method: "POST",
    headers: { Authorization: "Bearer not-the-secret" },
  });
  assert.equal(wrongSecret.status, 401);

  // Past the gate; this test server just has no database to work with.
  const withSecret = await fetch(`${server.baseUrl}/api/jobs/process`, {
    method: "POST",
    headers: { Authorization: "Bearer test-cron-secret" },
  });
  assert.equal(withSecret.status, 500);
  assert.match((await withSecret.json()).error, /Supabase is not configured/i);
});

// The hidden fields of the login form, which name its server action. A
// browser without JavaScript posts them along with the password.
function readHiddenFields(html) {
  const unescape = (text) =>
    text
      .replaceAll("&quot;", '"')
      .replaceAll("&#x27;", "'")
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&amp;", "&");
  const fields = new Map();

  for (const match of html.matchAll(
    /<input type="hidden" name="([^"]+)"(?: value="([^"]*)")?/g,
  )) {
    fields.set(unescape(match[1]), unescape(match[2] ?? ""));
  }

  return fields;
}

test("pages lead visitors and the owner to the right place", async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());

  const open = (path, headers = {}) =>
    fetch(`${server.baseUrl}${path}`, { redirect: "manual", headers });
  const leadsTo = async (path, target, headers) => {
    const response = await open(path, headers);

    assert.equal(response.status, 307, `${path} should redirect`);
    assert.equal(
      new URL(response.headers.get("location"), server.baseUrl).pathname +
        new URL(response.headers.get("location"), server.baseUrl).search,
      target,
    );
  };

  // The front door: a visitor looks around, the owner decides.
  await leadsTo("/", "/library");

  const login = await fetch(`${server.baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: server.baseUrl },
    body: JSON.stringify({ password: "test-password" }),
  });
  const cookie = login.headers.get("set-cookie");
  assert(cookie, "login should set an admin cookie");

  await leadsTo("/", "/triage", { Cookie: cookie });

  // Links from before papers had pages of their own.
  await leadsTo("/?paper=2412.07947", "/paper/2412.07947");
  await leadsTo("/?paper=..%2Flogin", "/library");
  await leadsTo("/profile", "/settings");

  // The owner's screens send a visitor to the login page and back.
  await leadsTo("/reading", "/login?next=/reading");
  await leadsTo("/settings", "/login?next=/settings");

  // An address that cannot be a paper is not looked up at all.
  const notAPaper = await open("/paper/not-a-paper");
  assert.equal(notAPaper.status, 404);
  assert.match(await notAPaper.text(), /This page does not exist/);

  const nowhere = await open("/no-such-page");
  assert.equal(nowhere.status, 404);
  assert.match(await nowhere.text(), /This page does not exist/);

  // The routes of the first interface are gone.
  for (const path of ["/api/activity", "/api/projects"]) {
    assert.equal((await open(path)).status, 404, `${path} should be gone`);
  }

  for (const path of [
    "/api/papers/00000000-0000-4000-8000-000000000000/retry",
    "/api/papers/00000000-0000-4000-8000-000000000000/reprocess",
  ]) {
    const response = await fetch(`${server.baseUrl}${path}`, {
      method: "POST",
      headers: { Origin: server.baseUrl, Cookie: cookie },
    });

    assert.equal(response.status, 404, `${path} should be gone`);
  }
});

test("the Triage screen is behind the login page", async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());

  const visitor = await fetch(`${server.baseUrl}/triage`, {
    redirect: "manual",
  });
  assert.equal(visitor.status, 307);
  assert.equal(visitor.headers.get("location"), "/login?next=/triage");

  const loginPage = await fetch(`${server.baseUrl}/login?next=/triage`);
  const loginHtml = await loginPage.text();
  assert.equal(loginPage.status, 200);
  assert.match(loginHtml, /Sign in/);
  // A visitor is shown nothing of the owner's screens.
  assert.doesNotMatch(loginHtml, /href="\/triage"/);
  assert.doesNotMatch(loginHtml, /Reading/);

  const fields = readHiddenFields(loginHtml);
  assert.equal(fields.get("next"), "/triage");

  // An address on another site is not kept as the place to go next.
  const hostilePage = await fetch(
    `${server.baseUrl}/login?next=${encodeURIComponent("//example.com/x")}`,
  );
  assert.equal(readHiddenFields(await hostilePage.text()).get("next"), "/triage");

  async function submit(password, origin) {
    const body = new FormData();

    for (const [name, value] of fields) {
      body.set(name, value);
    }

    body.set("password", password);

    return fetch(`${server.baseUrl}/login?next=/triage`, {
      method: "POST",
      body,
      redirect: "manual",
      headers: { Origin: origin },
    });
  }

  const wrong = await submit("not-the-password", server.baseUrl);
  assert.equal(wrong.status, 200);
  assert.equal(wrong.headers.get("set-cookie"), null);
  assert.match(await wrong.text(), /That password is not right\./);

  // The right password, but posted from another site.
  const foreign = await submit("test-password", "https://example.com");
  assert.notEqual(foreign.status, 303);
  assert.equal(foreign.headers.get("set-cookie"), null);
  await foreign.arrayBuffer();

  const right = await submit("test-password", server.baseUrl);
  assert.equal(right.status, 303);
  assert.match(right.headers.get("location") ?? "", /\/triage$/);

  const cookie = right.headers.get("set-cookie") ?? "";
  assert.match(cookie, /^__Host-paper_library_admin=/);
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=strict/i);
  assert.match(cookie, /Secure/i);
  assert.match(cookie, /Path=\//i);

  // The cookie is the one the API accepts, and the login page now sends the
  // owner straight on.
  const session = await fetch(`${server.baseUrl}/api/auth/session`, {
    headers: { Cookie: cookie.split(";")[0] },
  });
  assert.equal((await session.json()).isAdmin, true);

  const loginAgain = await fetch(`${server.baseUrl}/login?next=/triage`, {
    headers: { Cookie: cookie.split(";")[0] },
    redirect: "manual",
  });
  assert.equal(loginAgain.status, 307);
  assert.equal(loginAgain.headers.get("location"), "/triage");
});
