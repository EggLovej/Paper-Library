import { expect, test, type Page } from "@playwright/test";
import { createHmac } from "node:crypto";

function createBrowserRatingToken(
  paperId: string,
  rating: string,
  nonce: string,
) {
  const expiresAt = Math.floor(Date.now() / 1000) + 60 * 60;
  const payload = ["v1", paperId, rating, expiresAt, nonce].join(":");
  const signature = createHmac("sha256", "playwright-email-action-secret")
    .update(payload)
    .digest("base64url");

  return `v1.${expiresAt}.${nonce}.${signature}`;
}

const publicPapers = [
  {
    id: "paper-alpha",
    arxiv_id: "2608.00001",
    url: "https://arxiv.org/pdf/2608.00001",
    title: "Paper Alpha",
    authors: ["Ada Author"],
    abstract: "Alpha abstract.",
    summary_overview: "Alpha digest.",
    summary_contributions: "Alpha contribution.",
    summary_prior_work_delta: "Alpha prior work.",
    summary_project_ideas: ["Build alpha."],
    rating: null,
    processing_status: "completed",
    processing_model: "gemini-2.5-flash",
    created_at: "2026-08-01T10:00:00.000Z",
    latest_job: {
      id: "job-alpha",
      paper_id: "paper-alpha",
      status: "completed",
      attempts: 1,
    },
  },
  {
    id: "paper-beta",
    arxiv_id: "2608.00002",
    url: "https://arxiv.org/pdf/2608.00002",
    title: "Paper Beta",
    authors: ["Ben Author"],
    abstract: "Beta abstract.",
    summary_overview: "Beta digest.",
    summary_contributions: "Beta contribution.",
    summary_prior_work_delta: "Beta prior work.",
    summary_project_ideas: ["Build beta."],
    rating: null,
    processing_status: "completed",
    processing_model: "gemini-2.5-flash",
    created_at: "2026-08-01T09:00:00.000Z",
    latest_job: {
      id: "job-beta",
      paper_id: "paper-beta",
      status: "completed",
      attempts: 1,
    },
  },
];

const adminPapers = publicPapers.map((paper) => ({
  ...paper,
  source: "scholar_inbox",
  source_paper_id: `source-${paper.id}`,
  source_message_id: `message-${paper.id}`,
  processing_error: "Admin-only processing detail.",
  latest_job: {
    ...paper.latest_job,
    last_error: "Admin-only job detail.",
  },
}));

async function mockPaperLibrary(page: Page, initialAdmin = false) {
  let isAdmin = initialAdmin;
  let paperGetCount = 0;
  const ratingUpdates: Array<{ paperId: string; rating: string | null }> = [];

  await page.route("**/api/auth/session", async (route) => {
    await route.fulfill({ json: { isAdmin } });
  });
  await page.route("**/api/auth/login", async (route) => {
    isAdmin = true;
    await route.fulfill({ json: { isAdmin: true } });
  });
  await page.route("**/api/auth/logout", async (route) => {
    isAdmin = false;
    await route.fulfill({ json: { isAdmin: false } });
  });
  await page.route(/\/api\/projects(?:\?.*)?$/, async (route) => {
    await route.fulfill({ json: { projects: [] } });
  });
  await page.route(/\/api\/papers(?:\?.*)?$/, async (route) => {
    paperGetCount += 1;
    await route.fulfill({ json: { papers: isAdmin ? adminPapers : publicPapers } });
  });
  await page.route("**/api/papers/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const paperId = url.pathname.split("/").at(-1) ?? "";

    if (request.method() === "PATCH") {
      const body = request.postDataJSON() as { rating?: string | null };
      ratingUpdates.push({ paperId, rating: body.rating ?? null });
      const paper = adminPapers.find((item) => item.id === paperId);
      await route.fulfill({
        json: { paper: paper ? { ...paper, rating: body.rating ?? null } : null },
      });
      return;
    }

    await route.fulfill({ status: 404, json: { error: "Not mocked." } });
  });

  return {
    get isAdmin() {
      return isAdmin;
    },
    get paperGetCount() {
      return paperGetCount;
    },
    ratingUpdates,
  };
}

test("the client follows bounded paper and project pages", async ({ page }) => {
  const requestedPaperCursors: Array<string | null> = [];
  const requestedProjectCursors: Array<string | null> = [];

  await page.route("**/api/auth/session", async (route) => {
    await route.fulfill({ json: { isAdmin: false } });
  });
  await page.route(/\/api\/papers(?:\?.*)?$/, async (route) => {
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    requestedPaperCursors.push(cursor);

    await route.fulfill({
      json:
        cursor === "paper-page-2"
          ? {
              papers: [publicPapers[1]],
              pagination: { hasMore: false, nextCursor: null },
            }
          : {
              papers: [publicPapers[0]],
              pagination: { hasMore: true, nextCursor: "paper-page-2" },
            },
    });
  });
  await page.route(/\/api\/projects(?:\?.*)?$/, async (route) => {
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    requestedProjectCursors.push(cursor);

    await route.fulfill({
      json: {
        projects: [],
        pagination:
          cursor === "project-page-2"
            ? { hasMore: false, nextCursor: null }
            : { hasMore: true, nextCursor: "project-page-2" },
      },
    });
  });

  await page.goto("/");

  await expect(page.getByRole("button", { name: "Open Paper Alpha" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open Paper Beta" })).toBeVisible();
  await expect.poll(() => requestedPaperCursors).toEqual([null, "paper-page-2"]);
  await expect.poll(() => requestedProjectCursors).toEqual([
    null,
    "project-page-2",
  ]);
});

test("login reloads admin paper fields and logout removes them", async ({
  page,
}) => {
  const api = await mockPaperLibrary(page);
  await page.goto("/");

  await expect(page.getByRole("button", { name: "Open Paper Alpha" })).toBeVisible();
  expect(api.paperGetCount).toBe(1);

  await page.getByRole("button", { name: "Enter curator mode" }).click();
  await page.getByPlaceholder("Curator passphrase").fill("test-password");
  await page
    .getByRole("button", { name: "Unlock curator controls" })
    .click();

  await expect(page.getByText("Curator mode", { exact: true })).toBeVisible();
  await expect.poll(() => api.paperGetCount).toBe(2);
  await page.getByRole("button", { name: "Open Paper Alpha" }).click();
  await page.getByRole("tab", { name: "Details" }).click();
  await expect(page.getByText("Admin-only processing detail.")).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();

  await page.getByRole("button", { name: "Exit curator mode" }).click();
  await expect(
    page.getByRole("button", { name: "Enter curator mode" }),
  ).toBeVisible();
  await expect.poll(() => api.paperGetCount).toBe(3);

  await page.getByRole("button", { name: "Open Paper Alpha" }).click();
  await page.getByRole("tab", { name: "Details" }).click();
  await expect(page.getByText("Admin-only processing detail.")).toHaveCount(0);
});

test("paper row controls do not open the paper dialog", async ({ page }) => {
  const api = await mockPaperLibrary(page, true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  const verdict = page.getByLabel("Verdict for Paper Alpha");
  await expect(verdict).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Delete permanently" }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Toss", exact: true }),
  ).toHaveCount(0);
  await verdict.press(" ");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await verdict.selectOption("interested");
  await expect.poll(() => api.ratingUpdates).toEqual([
    { paperId: "paper-alpha", rating: "interested" },
  ]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("the paper dialog supports sequential triage and Escape", async ({
  page,
}) => {
  await mockPaperLibrary(page);
  await page.goto("/");

  const openAlpha = page.getByRole("button", { name: "Open Paper Alpha" });
  await openAlpha.click();

  const dialog = page.getByRole("dialog", { name: "Paper Alpha" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toBeFocused();

  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("dialog", { name: "Paper Beta" })).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("the dossier contains focus and exposes selected states", async ({
  page,
}) => {
  await mockPaperLibrary(page);
  await page.goto("/");

  const openAlpha = page.getByRole("button", { name: "Open Paper Alpha" });
  await openAlpha.click();

  const dialog = page.getByRole("dialog", { name: "Paper Alpha" });
  await expect(dialog).toBeFocused();
  await expect(page.locator("#paper-library-content")).toHaveAttribute(
    "inert",
    "",
  );
  await expect(page.locator("#paper-library-content")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  await expect
    .poll(() => page.evaluate(() => document.body.style.overflow))
    .toBe("hidden");

  await dialog.press("Shift+Tab");
  await expect(page.getByRole("button", { name: "Next" })).toBeFocused();

  const digestTab = page.getByRole("tab", { name: "Digest" });
  await digestTab.focus();
  await digestTab.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Contributions" })).toBeFocused();
  await expect(
    page.getByRole("tab", { name: "Contributions" }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "Contributions" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Technical" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(openAlpha).toBeFocused();
  await expect(page.locator("#paper-library-content")).not.toHaveAttribute(
    "inert",
    "",
  );
  await expect
    .poll(() => page.evaluate(() => document.body.style.overflow))
    .toBe("");
});

test("the phone layout keeps navigation compact and papers near the fold", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockPaperLibrary(page);
  await page.goto("/");

  await expect(
    page.locator("header").getByText("ArXiv Sieve", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Inbox · 2", { exact: true })).toBeVisible();
  await expect(page.locator("aside")).toBeHidden();

  const firstPaper = page.locator("article").first();
  await expect(firstPaper).toBeVisible();
  const firstPaperBox = await firstPaper.boundingBox();
  expect(firstPaperBox?.y).toBeLessThan(760);
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    )
    .toBe(true);

  await page.locator("summary").filter({ hasText: "Views" }).click();
  await expect(
    page.locator("header").getByRole("button", { name: "All Papers 2" }),
  ).toBeVisible();
  await page
    .locator("header")
    .getByRole("button", { name: "Inbox 2" })
    .click();

  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(
    page.getByRole("button", { name: "Switch to light mode" }),
  ).toBeVisible();
  const mobileDarkSurfaces = await page.evaluate(() => {
    const styles = getComputedStyle(document.documentElement);
    return ["--desk-bg", "--desk-surface", "--desk-surface-2"].map((name) =>
      styles.getPropertyValue(name).trim(),
    );
  });
  expect(new Set(mobileDarkSurfaces).size).toBe(3);

  await page.getByRole("button", { name: "Open Paper Alpha" }).click();
  await expect(
    page.getByRole("combobox", { name: "Dossier section", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("tablist", { name: "Dossier sections" })).toBeHidden();
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    )
    .toBe(true);
});

test("a paper email deep link opens the matching dossier", async ({ page }) => {
  await mockPaperLibrary(page);
  await page.goto("/?paper=paper-beta");

  await expect(page.getByRole("dialog", { name: "Paper Beta" })).toBeVisible();
});

test("a phone email link asks for confirmation without mutating on GET", async ({
  page,
}) => {
  const paperId = "12000000-0000-0000-0000-000000000099";
  const token = createBrowserRatingToken(
    paperId,
    "interested",
    "42000000-0000-4000-8000-000000000099",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `/api/papers/${paperId}/rate?rating=interested&token=${encodeURIComponent(token)}`,
  );

  await expect(
    page.getByRole("heading", { name: "Confirm Save" }),
  ).toBeVisible();
  const confirmButton = page.getByRole("button", {
    name: "Confirm Save",
  });
  await expect(confirmButton).toBeVisible();
  await expect(page.locator("form")).toHaveAttribute("method", "post");

  const buttonBox = await confirmButton.boundingBox();
  expect(buttonBox?.height).toBeGreaterThanOrEqual(48);
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    )
    .toBe(true);
});
