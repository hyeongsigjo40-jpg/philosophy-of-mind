import OpenAI from "openai";
import {
  saveDocumentWithChunks,
  type DocumentSourceType,
} from "@/lib/document-store";

export const runtime = "nodejs";

type CreateDocumentRequest = {
  title?: string;
  content?: string;
  sourceType?: DocumentSourceType;
};

const allowedSourceTypes: DocumentSourceType[] = [
  "ppt",
  "paper",
  "lecture_note",
  "personal_note",
];

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as CreateDocumentRequest;
    const title = body.title?.trim();
    const content = body.content?.trim();
    const sourceType = body.sourceType ?? "personal_note";

    if (!title) {
      return Response.json({ error: "제목을 입력해 주세요." }, { status: 400 });
    }

    if (!content) {
      return Response.json({ error: "내용을 입력해 주세요." }, { status: 400 });
    }

    if (!allowedSourceTypes.includes(sourceType)) {
      return Response.json({ error: "지원하지 않는 자료 유형입니다." }, { status: 400 });
    }

    if (!process.env.OPENAI_API_KEY) {
      return Response.json(
        { error: "OPENAI_API_KEY가 설정되어 있지 않습니다." },
        { status: 500 },
      );
    }

    const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    const result = await saveDocumentWithChunks({
      openai,
      title,
      content,
      sourceType,
      fileType: "note",
      metadata: {
        ingestion_method: "manual_text_note",
      },
    });

    if (!result.ok) {
      return Response.json({ error: result.message }, { status: 500 });
    }

    return Response.json(result);
  } catch (error) {
    console.error(error);
    return Response.json(
      {
        error:
          error instanceof Error ? error.message : "자료 저장 중 오류가 발생했습니다.",
      },
      { status: 500 },
    );
  }
}
