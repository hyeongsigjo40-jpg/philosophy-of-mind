"use client";

import { FormEvent, useMemo, useState } from "react";

type Role = "user" | "assistant";

type ChatMessage = {
  role: Role;
  content: string;
};

type Source = {
  id: string;
  source: "PPT" | "논문" | "강의 필기" | "내 노트";
  title: string;
  content: string;
  score: number;
  fileName?: string | null;
  pageNumber?: number | null;
  slideNumber?: number | null;
  chunkIndex?: number;
};

type ChatResponse = {
  answer?: string;
  error?: string;
  sources?: Source[];
  toolCalls?: { name: string; result: unknown }[];
};

type DocumentSourceType = "ppt" | "paper" | "lecture_note" | "personal_note";

type DocumentResponse = {
  ok?: boolean;
  error?: string;
  chunkCount?: number;
  pageCount?: number;
  extractedPageCount?: number;
  fileName?: string;
  document?: {
    id: string;
    title: string;
  };
};

async function readJsonOrError(response: Response) {
  const contentType = response.headers.get("content-type") ?? "";

  if (contentType.includes("application/json")) {
    return (await response.json()) as DocumentResponse;
  }

  const text = await response.text();
  return {
    error: `서버가 JSON 대신 ${response.status} 응답을 반환했습니다. ${text
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 160)}`,
  } satisfies DocumentResponse;
}

const examples = [
  "메리의 방 논증이 뭐야?",
  "능력지 반박을 시험 답안처럼 정리해줘",
  "방금 설명을 노트로 저장해줘",
  "내 노트에서 메리의 방 관련 내용을 찾아줘",
];

function sourceBadge(source: Source["source"]) {
  if (source === "PPT") return "bg-amber-200 text-amber-950";
  if (source === "논문") return "bg-rose-200 text-rose-950";
  if (source === "강의 필기") return "bg-sky-200 text-sky-950";
  return "bg-emerald-200 text-emerald-950";
}

export default function Home() {
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: "assistant",
      content:
        "안녕하세요. 저는 Mind Philosophy Tutor입니다. 심리철학 개념을 질문하면 강의자료를 검색해 [PPT], [강의 필기], [내 노트] 출처를 나눠 설명하고, 요청하면 Supabase 노트도 저장/조회합니다.",
    },
  ]);
  const [sources, setSources] = useState<Source[]>([]);
  const [toolCalls, setToolCalls] = useState<ChatResponse["toolCalls"]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [noteSourceType, setNoteSourceType] =
    useState<DocumentSourceType>("personal_note");
  const [isSavingDocument, setIsSavingDocument] = useState(false);
  const [documentStatus, setDocumentStatus] = useState("");
  const [pdfTitle, setPdfTitle] = useState("");
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [isUploadingPdf, setIsUploadingPdf] = useState(false);
  const [pdfStatus, setPdfStatus] = useState("");

  const canSubmit = useMemo(
    () => input.trim().length > 0 && !isLoading,
    [input, isLoading],
  );

  async function sendMessage(nextInput?: string) {
    const text = (nextInput ?? input).trim();
    if (!text || isLoading) return;

    const nextMessages: ChatMessage[] = [...messages, { role: "user", content: text }];
    setMessages(nextMessages);
    setInput("");
    setIsLoading(true);
    setToolCalls([]);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          history: messages.map(({ role, content }) => ({ role, content })),
        }),
      });

      const data = (await response.json()) as ChatResponse;

      if (!response.ok) {
        throw new Error(data.error ?? "응답 생성 중 오류가 발생했습니다.");
      }

      setMessages([
        ...nextMessages,
        { role: "assistant", content: data.answer ?? "응답이 비어 있습니다." },
      ]);
      setSources(data.sources ?? []);
      setToolCalls(data.toolCalls ?? []);
    } catch (error) {
      setMessages([
        ...nextMessages,
        {
          role: "assistant",
          content:
            error instanceof Error
              ? `오류: ${error.message}`
              : "알 수 없는 오류가 발생했습니다.",
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendMessage();
  }

  async function handleDocumentSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = noteTitle.trim();
    const content = noteContent.trim();

    if (!title || !content || isSavingDocument) return;

    setIsSavingDocument(true);
    setDocumentStatus("임베딩 생성 후 Supabase에 저장하는 중입니다...");

    try {
      const response = await fetch("/api/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          content,
          sourceType: noteSourceType,
        }),
      });

      const data = await readJsonOrError(response);

      if (!response.ok) {
        throw new Error(data.error ?? "자료 저장 중 오류가 발생했습니다.");
      }

      setDocumentStatus(
        `저장 완료: ${data.chunkCount ?? 0}개 chunk가 RAG 검색 DB에 들어갔습니다.`,
      );
      setNoteTitle("");
      setNoteContent("");
    } catch (error) {
      setDocumentStatus(
        error instanceof Error
          ? `저장 실패: ${error.message}`
          : "저장 실패: 알 수 없는 오류가 발생했습니다.",
      );
    } finally {
      setIsSavingDocument(false);
    }
  }

  async function handlePdfSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!pdfFile || isUploadingPdf) return;

    setIsUploadingPdf(true);
    setPdfStatus("PDF 페이지 텍스트를 추출하고 embedding을 저장하는 중입니다...");

    try {
      const formData = new FormData();
      formData.append("file", pdfFile);
      if (pdfTitle.trim()) {
        formData.append("title", pdfTitle.trim());
      }

      const response = await fetch("/api/documents/pdf", {
        method: "POST",
        body: formData,
      });

      const data = await readJsonOrError(response);

      if (!response.ok) {
        throw new Error(data.error ?? "PDF 업로드 중 오류가 발생했습니다.");
      }

      setPdfStatus(
        `PDF 저장 완료: ${data.fileName ?? pdfFile.name} / ${data.extractedPageCount ?? 0}페이지 / ${data.chunkCount ?? 0}개 chunk`,
      );
      setPdfTitle("");
      setPdfFile(null);
    } catch (error) {
      setPdfStatus(
        error instanceof Error
          ? `PDF 저장 실패: ${error.message}`
          : "PDF 저장 실패: 알 수 없는 오류가 발생했습니다.",
      );
    } finally {
      setIsUploadingPdf(false);
    }
  }

  return (
    <main className="min-h-screen overflow-hidden bg-[#f4efe3] text-[#21190f]">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_20%_20%,rgba(214,84,48,0.18),transparent_28%),radial-gradient(circle_at_80%_10%,rgba(49,112,142,0.16),transparent_30%),linear-gradient(135deg,rgba(33,25,15,0.08),transparent_42%)]" />
      <section className="relative mx-auto flex min-h-screen w-full max-w-7xl flex-col gap-6 px-5 py-6 md:px-8 lg:grid lg:grid-cols-[1.1fr_0.9fr] lg:py-8">
        <div className="flex min-h-[72vh] flex-col rounded-[2rem] border border-[#21190f]/10 bg-[#fffaf0]/90 p-4 shadow-2xl shadow-[#21190f]/10 backdrop-blur md:p-6">
          <header className="mb-5 flex flex-col gap-4 border-b border-[#21190f]/10 pb-5 md:flex-row md:items-end md:justify-between">
            <div>
              <p className="mb-2 text-sm font-semibold uppercase tracking-[0.32em] text-[#a2472a]">
                RAG + Tools + Supabase
              </p>
              <h1 className="text-4xl font-black tracking-[-0.06em] md:text-6xl">
                Mind Philosophy Tutor
              </h1>
            </div>
            <div className="rounded-2xl bg-[#21190f] px-4 py-3 text-sm leading-6 text-[#fffaf0] md:max-w-xs">
              심리철학 강의자료를 먼저 찾고, 노트 저장/조회는 모델이 도구를 호출해서 처리합니다.
            </div>
          </header>

          <div className="flex-1 space-y-4 overflow-y-auto pr-1">
            {messages.map((message, index) => (
              <article
                key={`${message.role}-${index}`}
                className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[88%] whitespace-pre-wrap rounded-[1.5rem] px-5 py-4 text-[15px] leading-7 shadow-sm ${
                    message.role === "user"
                      ? "bg-[#d65430] text-white"
                      : "border border-[#21190f]/10 bg-white text-[#21190f]"
                  }`}
                >
                  {message.content}
                </div>
              </article>
            ))}
            {isLoading ? (
              <div className="w-fit rounded-full border border-[#21190f]/10 bg-white px-5 py-3 text-sm text-[#6f6252]">
                강의자료 검색 중... 모델이 조용히 철학자의 방을 뒤지고 있습니다.
              </div>
            ) : null}
          </div>

          <div className="mt-5 flex flex-wrap gap-2">
            {examples.map((example) => (
              <button
                key={example}
                type="button"
                onClick={() => void sendMessage(example)}
                className="rounded-full border border-[#21190f]/15 bg-white/70 px-4 py-2 text-sm font-semibold text-[#4d3b28] transition hover:-translate-y-0.5 hover:bg-white"
              >
                {example}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="mt-4 flex gap-3">
            <input
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder="예: 철학적 좀비 논증과 물리주의의 관계를 설명해줘"
              className="min-w-0 flex-1 rounded-2xl border border-[#21190f]/15 bg-white px-5 py-4 text-base outline-none transition focus:border-[#d65430] focus:ring-4 focus:ring-[#d65430]/15"
            />
            <button
              type="submit"
              disabled={!canSubmit}
              className="rounded-2xl bg-[#21190f] px-6 py-4 text-base font-bold text-white transition hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:bg-[#9d9183]"
            >
              질문
            </button>
          </form>
        </div>

        <aside className="grid gap-5">
          <section className="rounded-[2rem] border border-[#21190f]/10 bg-[#21190f] p-6 text-[#fffaf0] shadow-2xl shadow-[#21190f]/10">
            <p className="text-sm font-semibold uppercase tracking-[0.28em] text-[#f1b36d]">
              MVP checklist
            </p>
            <ul className="mt-4 space-y-3 text-sm leading-6 text-[#f8ead4]">
              <li>1. OpenAI Chat Completions로 답변 생성</li>
              <li>2. Supabase pgvector로 자료 chunk RAG 검색</li>
              <li>3. `save_note`, `list_notes` tool calling</li>
              <li>4. Supabase `documents`, `document_chunks` 저장/조회</li>
              <li>5. Vercel 환경변수만 넣으면 배포 가능</li>
            </ul>
          </section>

          <section className="rounded-[2rem] border border-[#21190f]/10 bg-[#fffaf0]/90 p-6 shadow-2xl shadow-[#21190f]/10 backdrop-blur">
            <p className="text-sm font-semibold uppercase tracking-[0.28em] text-[#a2472a]">
              Add Knowledge
            </p>
            <h2 className="mt-1 text-2xl font-black tracking-[-0.04em]">
              노트/PDF 추가
            </h2>
            <p className="mt-2 text-sm leading-6 text-[#6f6252]">
              텍스트 노트는 chunk로 잘리고, PDF는 페이지별 텍스트 추출 후 다시
              chunk로 잘립니다. 각 chunk는 OpenAI embedding을 거쳐 Supabase
              vector DB에 저장되고, 저장 직후 챗봇 RAG 검색에 포함됩니다.
            </p>

            <form onSubmit={handleDocumentSubmit} className="mt-4 space-y-3">
              <p className="text-xs font-black uppercase tracking-[0.2em] text-[#8a7b68]">
                직접 입력
              </p>
              <select
                value={noteSourceType}
                onChange={(event) =>
                  setNoteSourceType(event.target.value as DocumentSourceType)
                }
                className="w-full rounded-2xl border border-[#21190f]/15 bg-white px-4 py-3 text-sm font-semibold outline-none transition focus:border-[#d65430] focus:ring-4 focus:ring-[#d65430]/15"
              >
                <option value="personal_note">내 노트</option>
                <option value="lecture_note">강의 필기</option>
                <option value="paper">논문 메모</option>
                <option value="ppt">PPT 텍스트</option>
              </select>
              <input
                value={noteTitle}
                onChange={(event) => setNoteTitle(event.target.value)}
                placeholder="제목: 예) 메리의 방 능력지 반박 정리"
                className="w-full rounded-2xl border border-[#21190f]/15 bg-white px-4 py-3 text-sm outline-none transition focus:border-[#d65430] focus:ring-4 focus:ring-[#d65430]/15"
              />
              <textarea
                value={noteContent}
                onChange={(event) => setNoteContent(event.target.value)}
                placeholder="내용을 붙여넣으세요. 지금은 텍스트 직접 입력 MVP이고, 다음 단계에서 PPT/PDF 업로드를 붙이면 됩니다."
                rows={7}
                className="w-full resize-none rounded-2xl border border-[#21190f]/15 bg-white px-4 py-3 text-sm leading-6 outline-none transition focus:border-[#d65430] focus:ring-4 focus:ring-[#d65430]/15"
              />
              <button
                type="submit"
                disabled={
                  isSavingDocument || !noteTitle.trim() || !noteContent.trim()
                }
                className="w-full rounded-2xl bg-[#d65430] px-5 py-3 text-sm font-black text-white transition hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:bg-[#c7b9a6]"
              >
                {isSavingDocument ? "저장 중..." : "RAG 자료로 저장"}
              </button>
            </form>

            {documentStatus ? (
              <p className="mt-3 rounded-2xl bg-white px-4 py-3 text-sm leading-6 text-[#4d3b28]">
                {documentStatus}
              </p>
            ) : null}

            <form
              onSubmit={handlePdfSubmit}
              className="mt-5 space-y-3 border-t border-[#21190f]/10 pt-5"
            >
              <p className="text-xs font-black uppercase tracking-[0.2em] text-[#8a7b68]">
                PDF 업로드
              </p>
              <input
                value={pdfTitle}
                onChange={(event) => setPdfTitle(event.target.value)}
                placeholder="PDF 제목을 비워두면 파일명으로 저장됩니다"
                className="w-full rounded-2xl border border-[#21190f]/15 bg-white px-4 py-3 text-sm outline-none transition focus:border-[#d65430] focus:ring-4 focus:ring-[#d65430]/15"
              />
              <label className="block cursor-pointer rounded-2xl border border-dashed border-[#21190f]/25 bg-white px-4 py-4 text-sm leading-6 text-[#6f6252] transition hover:border-[#d65430]">
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  className="sr-only"
                  onChange={(event) => setPdfFile(event.target.files?.[0] ?? null)}
                />
                {pdfFile ? (
                  <span className="font-bold text-[#21190f]">{pdfFile.name}</span>
                ) : (
                  "PDF 파일 선택. MVP 기준 10MB 이하, 텍스트형 PDF 권장"
                )}
              </label>
              <button
                type="submit"
                disabled={isUploadingPdf || !pdfFile}
                className="w-full rounded-2xl bg-[#31708e] px-5 py-3 text-sm font-black text-white transition hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:bg-[#c7b9a6]"
              >
                {isUploadingPdf ? "PDF 저장 중..." : "PDF를 RAG 자료로 저장"}
              </button>
            </form>

            {pdfStatus ? (
              <p className="mt-3 rounded-2xl bg-white px-4 py-3 text-sm leading-6 text-[#4d3b28]">
                {pdfStatus}
              </p>
            ) : null}
          </section>

          <section className="rounded-[2rem] border border-[#21190f]/10 bg-[#fffaf0]/90 p-6 shadow-2xl shadow-[#21190f]/10 backdrop-blur">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold uppercase tracking-[0.28em] text-[#31708e]">
                  Retrieved Sources
                </p>
                <h2 className="mt-1 text-2xl font-black tracking-[-0.04em]">
                  검색된 근거
                </h2>
              </div>
              <span className="rounded-full bg-white px-3 py-1 text-xs font-bold text-[#6f6252]">
                {sources.length}개
              </span>
            </div>

            <div className="space-y-3">
              {sources.length === 0 ? (
                <p className="rounded-2xl border border-dashed border-[#21190f]/20 p-5 text-sm leading-6 text-[#6f6252]">
                  질문을 보내면 여기에서 Supabase vector search가 검색한 PPT, 논문, 강의 필기, 내 노트 근거가 표시됩니다.
                </p>
              ) : (
                sources.map((source) => (
                  <article
                    key={`${source.source}-${source.id}`}
                    className="rounded-2xl border border-[#21190f]/10 bg-white p-4"
                  >
                    <div className="mb-2 flex items-center gap-2">
                      <span
                        className={`rounded-full px-2.5 py-1 text-xs font-black ${sourceBadge(source.source)}`}
                      >
                        {source.source}
                      </span>
                      <span className="text-xs font-semibold text-[#8a7b68]">
                        score {source.score.toFixed(2)}
                      </span>
                    </div>
                    <h3 className="font-bold text-[#21190f]">{source.title}</h3>
                    {source.fileName || source.pageNumber || source.slideNumber ? (
                      <p className="mt-1 text-xs font-semibold text-[#8a7b68]">
                        {source.fileName ? `${source.fileName} · ` : ""}
                        {source.slideNumber
                          ? `slide ${source.slideNumber}`
                          : source.pageNumber
                            ? `p. ${source.pageNumber}`
                            : `chunk ${(source.chunkIndex ?? 0) + 1}`}
                      </p>
                    ) : null}
                    <p className="mt-2 line-clamp-4 text-sm leading-6 text-[#6f6252]">
                      {source.content}
                    </p>
                  </article>
                ))
              )}
            </div>

            {toolCalls && toolCalls.length > 0 ? (
              <div className="mt-5 rounded-2xl bg-[#e8f2ef] p-4 text-sm text-[#163f35]">
                <p className="font-black">Tool Calling 실행됨</p>
                {toolCalls.map((toolCall, index) => (
                  <p key={`${toolCall.name}-${index}`} className="mt-2 break-words">
                    {toolCall.name}: {JSON.stringify(toolCall.result)}
                  </p>
                ))}
              </div>
            ) : null}
          </section>
        </aside>
      </section>
    </main>
  );
}
