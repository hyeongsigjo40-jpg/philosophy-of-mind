import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import {
  mapMatchToRetrievedSource,
  saveDocumentWithChunks,
  searchDocumentChunks,
} from "@/lib/document-store";
import { formatContextForPrompt, retrieveContext } from "@/lib/rag";

export const runtime = "nodejs";

type ChatRequest = {
  message?: string;
  history?: { role: "user" | "assistant"; content: string }[];
};

const tools = [
  {
    type: "function" as const,
    function: {
      name: "save_note",
      description:
        "심리철학 공부 중 사용자가 저장하라고 요청한 내용을 Supabase 노트로 저장한다.",
      parameters: {
        type: "object",
        properties: {
          title: {
            type: "string",
            description: "노트 제목. 예: 메리의 방 핵심 정리",
          },
          content: {
            type: "string",
            description: "저장할 노트 본문",
          },
          tags: {
            type: "array",
            items: { type: "string" },
            description: "검색에 도움이 되는 짧은 태그 목록",
          },
        },
        required: ["title", "content"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "list_notes",
      description:
        "Supabase에 저장된 사용자의 심리철학 노트를 검색하거나 최근 노트를 불러온다.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "노트 제목이나 본문에서 찾을 검색어. 없으면 최근 노트를 조회한다.",
          },
          limit: {
            type: "number",
            description: "조회할 노트 수. 기본값 5, 최대 20.",
          },
        },
        additionalProperties: false,
      },
    },
  },
];

async function runToolCall(openai: OpenAI, name: string, rawArguments: string) {
  const args = rawArguments ? JSON.parse(rawArguments) : {};

  if (name === "save_note") {
    return saveDocumentWithChunks({
      openai,
      title: String(args.title ?? "무제 노트"),
      content: String(args.content ?? ""),
      sourceType: "personal_note",
      fileType: "note",
      metadata: {
        tags: Array.isArray(args.tags) ? args.tags.map(String) : [],
        ingestion_method: "tool_call",
      },
    });
  }

  if (name === "list_notes") {
    const result = await searchDocumentChunks({
      openai,
      query: typeof args.query === "string" ? args.query : "최근 내 노트",
      matchCount: typeof args.limit === "number" ? args.limit : 5,
    });

    return {
      ...result,
      sources: result.matches.map(mapMatchToRetrievedSource),
    };
  }

  return { ok: false, message: `Unknown tool: ${name}` };
}

export async function POST(request: Request) {
  try {
    const { message, history = [] } = (await request.json()) as ChatRequest;

    if (!message?.trim()) {
      return Response.json({ error: "질문을 입력해 주세요." }, { status: 400 });
    }

    if (!process.env.OPENAI_API_KEY) {
      return Response.json(
        {
          error:
            "OPENAI_API_KEY가 설정되어 있지 않습니다. .env.local 또는 Vercel 환경변수에 추가해 주세요.",
        },
        { status: 500 },
      );
    }

    const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    const sources = await retrieveContext(openai, message);
    const context = formatContextForPrompt(sources);

    const trimmedHistory = history.slice(-6);
    const messages: ChatCompletionMessageParam[] = [
      {
        role: "system",
        content: [
          "너는 Mind Philosophy Tutor, 심리철학 강의 전용 한국어 학습 챗봇이다.",
          "반드시 제공된 RAG 자료를 우선 사용하고, 답변에는 [PPT], [강의 필기], [내 노트] 출처 태그를 구분해서 보여줘.",
          "자료에 없는 일반 지식을 보충할 수는 있지만, 그 경우 [일반 설명]이라고 표시해.",
          "사용자가 노트를 저장하라고 하면 save_note 도구를 호출하고, 노트를 보여달라거나 검색해달라고 하면 list_notes 도구를 호출해.",
          "답변은 실습용 MVP에 맞게 간결하되, 시험 공부에 바로 쓸 수 있게 핵심 논점과 반론을 정리해.",
        ].join("\n"),
      },
      ...trimmedHistory.map((item) => ({
        role: item.role,
        content: item.content,
      })),
      {
        role: "user",
        content: `RAG 검색 결과:\n${context}\n\n사용자 질문:\n${message}`,
      },
    ];

    const firstCompletion = await openai.chat.completions.create({
      model: process.env.OPENAI_MODEL ?? "gpt-4.1-mini",
      messages,
      tools,
      tool_choice: "auto",
      temperature: 0.2,
    });

    const firstMessage = firstCompletion.choices[0]?.message;
    const toolCalls = firstMessage?.tool_calls ?? [];
    const toolResults: { name: string; result: unknown }[] = [];

    if (toolCalls.length > 0 && firstMessage) {
      messages.push(firstMessage);

      for (const toolCall of toolCalls) {
        if (toolCall.type !== "function") {
          continue;
        }

        const result = await runToolCall(
          openai,
          toolCall.function.name,
          toolCall.function.arguments,
        );
        toolResults.push({ name: toolCall.function.name, result });
        messages.push({
          role: "tool",
          tool_call_id: toolCall.id,
          content: JSON.stringify(result),
        });
      }

      const finalCompletion = await openai.chat.completions.create({
        model: process.env.OPENAI_MODEL ?? "gpt-4.1-mini",
        messages,
        temperature: 0.2,
      });

      return Response.json({
        answer: finalCompletion.choices[0]?.message.content ?? "응답을 생성하지 못했습니다.",
        sources,
        toolCalls: toolResults,
      });
    }

    return Response.json({
      answer: firstMessage?.content ?? "응답을 생성하지 못했습니다.",
      sources,
      toolCalls: toolResults,
    });
  } catch (error) {
    console.error(error);
    return Response.json(
      {
        error:
          error instanceof Error ? error.message : "알 수 없는 오류가 발생했습니다.",
      },
      { status: 500 },
    );
  }
}
