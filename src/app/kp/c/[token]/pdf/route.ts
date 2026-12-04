import { buildProposalContent } from "@/lib/proposal/content";
import { loadProposalContext } from "@/lib/proposal/context.server";
import { proposalFileName } from "@/lib/proposal/link";
import { loadProposalLink } from "@/lib/proposal/link.server";
import { renderProposalPdfDocument } from "@/lib/proposal/pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PDF веб-версии КП из карточки клиента: `/kp/c/<токен>/pdf` — в браузере,
 * `?download=1` — файлом. Тот же лист, что во вложении письма: переменные,
 * сохранённые при отправке, и дата отправки; имя файла — как у вложения.
 */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const link = await loadProposalLink(token);
  if (!link) {
    console.warn("[kp-link] pdf rejected: bad token or deleted link");
    return new Response("Ссылка на предложение недействительна", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  const content = buildProposalContent(link.vars, await loadProposalContext(link.sentAt));
  const render = renderProposalPdfDocument(content);
  const download = new URL(request.url).searchParams.get("download") === "1";
  console.info(`[kp-link] pdf served link=${link.id} download=${download ? "yes" : "no"} bytes=${render.buffer.length}`);
  const utf8 = proposalFileName(content.companyName ?? "");
  return new Response(new Uint8Array(render.buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="WeSetup-KP.pdf"; filename*=UTF-8''${encodeURIComponent(utf8)}`,
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
