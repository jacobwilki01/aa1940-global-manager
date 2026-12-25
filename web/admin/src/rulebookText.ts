// Turns the admin's rulebook file into page texts in the browser, so only text (a few hundred KB) is uploaded.
import type { RulebookPageText } from "@aa40/shared";

/** Plain text: pages split at form feeds (as pdftotext writes them), else into chunks of about 4,000 characters at paragraph breaks. */
export function splitTextPages(text: string, size = 4000): RulebookPageText[] {
  const clean = text.replace(/\r\n?/g, "\n");
  let parts = clean.split("\f");
  if (parts.length === 1) {
    parts = [];
    let cur = "";
    for (const para of clean.split(/\n\s*\n/)) {
      if (cur && cur.length + para.length > size) { parts.push(cur); cur = ""; }
      cur += (cur ? "\n\n" : "") + para;
    }
    if (cur) parts.push(cur);
  }
  return parts.map((t, i) => ({ number: i + 1, text: t.trim() })).filter((p) => p.text.length > 0);
}

/** PDF: the text layer of each page, numbered as in the PDF. pdf.js loads only when a PDF is picked. */
export async function pdfPages(data: ArrayBuffer, onProgress?: (done: number, total: number) => void): Promise<RulebookPageText[]> {
  const [{ getDocument, GlobalWorkerOptions }, worker] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  GlobalWorkerOptions.workerSrc = worker.default;
  const task = getDocument({ data }), pdf = await task.promise;
  const pages: RulebookPageText[] = [];
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      let text = "";
      for (const item of content.items) {
        if (!("str" in item)) continue;
        text += item.str + (item.hasEOL ? "\n" : item.str.endsWith(" ") ? "" : " ");
      }
      text = text.replace(/[ \t]+\n/g, "\n").replace(/[ \t]{2,}/g, " ").trim();
      if (text) pages.push({ number: n, text });
      onProgress?.(n, pdf.numPages);
    }
  } finally {
    await task.destroy();
  }
  return pages;
}
