import OpenAI from "openai";
import { createRequire } from "node:module";
import { saveDocumentPagesWithChunks } from "@/lib/document-store";

export const runtime = "nodejs";

const MAX_PDF_SIZE = 10 * 1024 * 1024;
const require = createRequire(import.meta.url);
const pdfParse = require("pdf-parse/lib/pdf-parse.js") as (
  buffer: Buffer,
  options: {
    pagerender: (pageData: PdfPageData) => Promise<string>;
  },
) => Promise<{
  numpages: number;
  text: string;
}>;

type PdfPage = {
  pageNumber: number;
  content: string;
};

type PdfPageData = {
  getTextContent: (options?: {
    normalizeWhitespace?: boolean;
    disableCombineTextItems?: boolean;
  }) => Promise<{
    items: {
      str?: string;
      transform?: number[];
    }[];
  }>;
};

function sanitizeTitle(fileName: string) {
  return fileName.replace(/\.pdf$/i, "").replaceAll("_", " ").trim();
}

async function renderPageText(pageData: PdfPageData) {
  const textContent = await pageData.getTextContent({
    normalizeWhitespace: false,
    disableCombineTextItems: false,
  });
  let text = "";
  let lastY: number | undefined;

  for (const item of textContent.items) {
    if (typeof item.str !== "string") continue;
    const currentY = item.transform?.[5];

    if (lastY !== undefined && currentY !== undefined && currentY !== lastY) {
      text += "\n";
    } else if (text && !text.endsWith("\n")) {
      text += " ";
    }

    text += item.str;
    lastY = currentY;
  }

  return text.replace(/[ \t]+\n/g, "\n").replace(/[ \t]{2,}/g, " ").trim();
}

export async function POST(request: Request) {
  try {
    if (!process.env.OPENAI_API_KEY) {
      return Response.json(
        { error: "OPENAI_API_KEY가 설정되어 있지 않습니다." },
        { status: 500 },
      );
    }

    const formData = await request.formData();
    const file = formData.get("file");
    const titleValue = formData.get("title");

    if (!(file instanceof File)) {
      return Response.json({ error: "PDF 파일을 선택해 주세요." }, { status: 400 });
    }

    if (file.size > MAX_PDF_SIZE) {
      return Response.json(
        { error: "PDF는 MVP 기준 10MB 이하만 업로드할 수 있습니다." },
        { status: 400 },
      );
    }

    if (!file.name.toLowerCase().endsWith(".pdf")) {
      return Response.json({ error: "PDF 파일만 업로드할 수 있습니다." }, { status: 400 });
    }

    const title =
      typeof titleValue === "string" && titleValue.trim()
        ? titleValue.trim()
        : sanitizeTitle(file.name);

    const buffer = Buffer.from(await file.arrayBuffer());
    const extractedPages: PdfPage[] = [];
    let currentPage = 0;
    const result = await pdfParse(buffer, {
      pagerender: async (pageData) => {
        currentPage += 1;
        const pageText = await renderPageText(pageData);

        if (pageText) {
          extractedPages.push({ pageNumber: currentPage, content: pageText });
        }

        return pageText;
      },
    });

    const pages = extractedPages.length
      ? extractedPages
      : result.text.trim()
        ? [{ pageNumber: 1, content: result.text.trim() }]
        : [];

    if (pages.length === 0) {
      return Response.json(
        {
          error:
            "PDF에서 추출 가능한 텍스트를 찾지 못했습니다. 스캔 이미지 PDF라면 OCR 단계가 추가로 필요합니다.",
        },
        { status: 400 },
      );
    }

    const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    const saveResult = await saveDocumentPagesWithChunks({
      openai,
      title,
      pages,
      sourceType: "paper",
      fileType: "pdf",
      fileName: file.name,
      metadata: {
        ingestion_method: "pdf_upload",
        original_file_name: file.name,
        page_count: result.numpages,
      },
    });

    if (!saveResult.ok) {
      return Response.json({ error: saveResult.message }, { status: 500 });
    }

    return Response.json({
      ...saveResult,
      pageCount: result.numpages,
      extractedPageCount: pages.length,
      fileName: file.name,
    });
  } catch (error) {
    console.error(error);
    return Response.json(
      {
        error:
          error instanceof Error ? error.message : "PDF 업로드 중 오류가 발생했습니다.",
      },
      { status: 500 },
    );
  }
}
