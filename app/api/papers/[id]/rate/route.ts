import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

// The report emails of the first version carried links that rated a paper
// with one click. Papers are rated in Telegram and in the app now, so such a
// link no longer changes anything: it says so and leads to the paper.

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MOVED_MESSAGE =
  "Rating by email link is no longer available. Papers are rated in Telegram or in the app.";

// Where the paper of an old link can be read. The list of papers is public,
// so this gives nothing away.
async function findPaperLink(paperId: string) {
  const supabase = createSupabaseServerClient();

  if (!supabase || !UUID_PATTERN.test(paperId)) {
    return "/";
  }

  const { data } = await supabase
    .from("papers_public")
    .select("arxiv_id")
    .eq("id", paperId)
    .maybeSingle();

  return data?.arxiv_id ? `/?paper=${encodeURIComponent(data.arxiv_id)}` : "/";
}

function movedHtml(paperLink: string) {
  const linkText = paperLink === "/" ? "Open the library" : "Open the paper";

  return `<!doctype html>
    <html>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Rating has moved to Telegram</title>
      </head>
      <body style="margin:0;background:#f4f4f5;color:#18181b;font-family:Arial,sans-serif;">
        <main style="max-width:520px;margin:15vh auto;padding:28px;border:1px solid #e4e4e7;border-radius:8px;background:#fff;">
          <p style="margin:0 0 8px;color:#0f766e;font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;">ArXiv Sieve</p>
          <h1 style="margin:0 0 12px;font-size:24px;">Rating has moved to Telegram</h1>
          <p style="margin:0 0 16px;color:#52525b;font-size:15px;line-height:1.6;">This link comes from an old report email and no longer changes anything. Papers are now rated on their card in Telegram, or in the app.</p>
          <p style="margin:0;font-size:15px;"><a href="${paperLink}" style="color:#0f766e;font-weight:700;">${linkText}</a></p>
        </main>
      </body>
    </html>`;
}

export async function GET(
  _request: Request,
  context: RouteContext<"/api/papers/[id]/rate">,
) {
  const { id } = await context.params;

  return new Response(movedHtml(await findPaperLink(id)), {
    status: 410,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export function POST() {
  return Response.json({ error: MOVED_MESSAGE }, { status: 410 });
}
