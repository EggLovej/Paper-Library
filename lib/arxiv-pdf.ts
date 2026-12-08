import { fetchExternalResource } from "./external-request.ts";
import { RetryablePaperProcessingError } from "./paper-processing-errors.ts";

const ARXIV_PDF_TIMEOUT_MS = 30_000;
// The largest paper met so far has 43 MB, mostly figures. The reader uploads
// a PDF this large instead of sending it inside its request.
const ARXIV_PDF_MAX_BYTES = 80 * 1024 * 1024;

export async function downloadArxivPdf(arxivId: string) {
  const { response: pdfResponse, body: pdfBytes } = await fetchExternalResource(
    `https://arxiv.org/pdf/${arxivId}`,
    { headers: { Accept: "application/pdf" } },
    {
      service: "arxiv",
      timeoutMs: ARXIV_PDF_TIMEOUT_MS,
      maxBytes: ARXIV_PDF_MAX_BYTES,
    },
  );
  const pdfContentType = pdfResponse.headers.get("content-type") ?? "";

  if (!pdfContentType.toLowerCase().startsWith("application/pdf")) {
    // arXiv answers 200 with an HTML notice while a new paper's PDF is still
    // being generated, so this is worth another attempt.
    throw new RetryablePaperProcessingError(
      "arXiv did not return a PDF for this paper yet.",
    );
  }

  return pdfBytes;
}
