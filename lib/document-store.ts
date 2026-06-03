import OpenAI from "openai";
import { getSupabaseServerClient } from "./supabase-server";

export type DocumentSourceType = "ppt" | "paper" | "lecture_note" | "personal_note";
export type DocumentFileType = "pptx" | "pdf" | "note" | "text";
export type DisplaySource = "PPT" | "논문" | "강의 필기" | "내 노트";

export type DocumentChunkMatch = {
  id: string;
  document_id: string;
  title: string;
  file_name: string | null;
  file_type: DocumentFileType;
  source_type: DocumentSourceType;
  source_label: string;
  page_number: number | null;
  slide_number: number | null;
  chunk_index: number;
  content: string;
  metadata: Record<string, unknown>;
  similarity: number;
};

type DocumentChunkRow = {
  id: string;
  document_id: string;
  source_label: string;
  page_number: number | null;
  slide_number: number | null;
  chunk_index: number;
  content: string;
  embedding: string | number[] | null;
  metadata: Record<string, unknown>;
  documents: {
    title: string;
    file_name: string | null;
    file_type: DocumentFileType;
    source_type: DocumentSourceType;
  } | null;
};

export type RetrievedDocumentSource = {
  id: string;
  source: DisplaySource;
  title: string;
  content: string;
  score: number;
  fileName?: string | null;
  pageNumber?: number | null;
  slideNumber?: number | null;
  chunkIndex?: number;
};

const CHUNK_SIZE = 900;
const CHUNK_OVERLAP = 120;

type ChunkRecord = {
  content: string;
  pageNumber: number | null;
  slideNumber: number | null;
  chunkIndex: number;
};

export function toDisplaySource(sourceType: DocumentSourceType): DisplaySource {
  if (sourceType === "ppt") return "PPT";
  if (sourceType === "paper") return "논문";
  if (sourceType === "lecture_note") return "강의 필기";
  return "내 노트";
}

export function toSourceLabel(sourceType: DocumentSourceType) {
  return toDisplaySource(sourceType);
}

function chunkText(content: string) {
  const normalized = content.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const chunks: string[] = [];
  let cursor = 0;

  while (cursor < normalized.length) {
    const end = Math.min(cursor + CHUNK_SIZE, normalized.length);
    const slice = normalized.slice(cursor, end).trim();

    if (slice) chunks.push(slice);
    if (end >= normalized.length) break;

    cursor = Math.max(end - CHUNK_OVERLAP, cursor + 1);
  }

  return chunks;
}

function parseVector(vector: string | number[] | null) {
  if (Array.isArray(vector)) return vector;
  if (!vector) return [];

  return vector
    .replace(/^\[/, "")
    .replace(/\]$/, "")
    .split(",")
    .map(Number)
    .filter((value) => Number.isFinite(value));
}

function cosineSimilarity(a: number[], b: number[]) {
  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }

  if (!normA || !normB) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export async function embedTexts(openai: OpenAI, input: string[]) {
  if (input.length === 0) return [];

  const response = await openai.embeddings.create({
    model: process.env.OPENAI_EMBEDDING_MODEL ?? "text-embedding-3-small",
    input,
  });

  return response.data.map((item) => item.embedding);
}

export async function saveDocumentWithChunks(input: {
  openai: OpenAI;
  title: string;
  content: string;
  sourceType: DocumentSourceType;
  fileType?: DocumentFileType;
  fileName?: string;
  metadata?: Record<string, unknown>;
}) {
  return saveDocumentPagesWithChunks({
    openai: input.openai,
    title: input.title,
    pages: [{ pageNumber: null, content: input.content }],
    sourceType: input.sourceType,
    fileType: input.fileType,
    fileName: input.fileName,
    metadata: input.metadata,
  });
}

export async function saveDocumentPagesWithChunks(input: {
  openai: OpenAI;
  title: string;
  pages: { pageNumber: number | null; content: string }[];
  sourceType: DocumentSourceType;
  fileType?: DocumentFileType;
  fileName?: string;
  metadata?: Record<string, unknown>;
}) {
  const supabase = getSupabaseServerClient();

  if (!supabase) {
    return {
      ok: false,
      message:
        "Supabase 환경변수가 없어 자료를 저장하지 못했습니다. SUPABASE_URL과 SUPABASE_SERVICE_ROLE_KEY를 설정하세요.",
    };
  }

  const chunks: ChunkRecord[] = input.pages.flatMap((page) =>
    chunkText(page.content).map((content, index) => ({
      content,
      pageNumber: page.pageNumber,
      slideNumber: null,
      chunkIndex: index,
    })),
  );

  if (chunks.length === 0) {
    return { ok: false, message: "저장할 내용이 비어 있습니다." };
  }

  const embeddings = await embedTexts(
    input.openai,
    chunks.map((chunk) => {
      const pageLabel = chunk.pageNumber ? `p. ${chunk.pageNumber}` : "note";
      return `${input.title} / ${pageLabel}\n${chunk.content}`;
    }),
  );

  const { data: document, error: documentError } = await supabase
    .from("documents")
    .insert({
      title: input.title,
      file_name: input.fileName ?? null,
      file_type: input.fileType ?? "note",
      source_type: input.sourceType,
    })
    .select("id,title,file_name,file_type,source_type,created_at")
    .single();

  if (documentError || !document) {
    return {
      ok: false,
      message: documentError?.message ?? "문서 row를 생성하지 못했습니다.",
    };
  }

  const sourceLabel = toSourceLabel(input.sourceType);
  const { error: chunksError } = await supabase.from("document_chunks").insert(
    chunks.map((content, index) => ({
      document_id: document.id,
      source_label: sourceLabel,
      page_number: content.pageNumber,
      slide_number: content.slideNumber,
      chunk_index: content.chunkIndex,
      content: content.content,
      embedding: embeddings[index],
      metadata: {
        ...(input.metadata ?? {}),
        title: input.title,
        source_type: input.sourceType,
        page_number: content.pageNumber,
        file_name: input.fileName ?? null,
      },
    })),
  );

  if (chunksError) {
    await supabase.from("documents").delete().eq("id", document.id);
    return { ok: false, message: chunksError.message };
  }

  return {
    ok: true,
    document,
    chunkCount: chunks.length,
  };
}

export async function searchDocumentChunks(input: {
  openai: OpenAI;
  query: string;
  matchCount?: number;
}) {
  const supabase = getSupabaseServerClient();

  if (!supabase) {
    return {
      ok: false,
      message:
        "Supabase 환경변수가 없어 문서 chunk를 검색하지 못했습니다.",
      matches: [] as DocumentChunkMatch[],
    };
  }

  const [queryEmbedding] = await embedTexts(input.openai, [`질문: ${input.query}`]);

  const { data, error } = await supabase.rpc("match_document_chunks", {
    query_embedding: queryEmbedding,
    match_count: input.matchCount ?? 8,
  });

  if (!error && data?.length) {
    return {
      ok: true,
      matches: data as DocumentChunkMatch[],
    };
  }

  const fallback = await supabase
    .from("document_chunks")
    .select(
      "id,document_id,source_label,page_number,slide_number,chunk_index,content,embedding,metadata,documents(title,file_name,file_type,source_type)",
    )
    .not("embedding", "is", null)
    .limit(200)
    .returns<DocumentChunkRow[]>();

  if (fallback.error) {
    return {
      ok: false,
      message: error?.message ?? fallback.error.message,
      matches: [] as DocumentChunkMatch[],
    };
  }

  return {
    ok: true,
    matches: (fallback.data ?? [])
      .filter((row) => row.documents)
      .map((row) => {
        const document = row.documents;
        const similarity = cosineSimilarity(queryEmbedding, parseVector(row.embedding));

        return {
          id: row.id,
          document_id: row.document_id,
          title: document?.title ?? "무제 문서",
          file_name: document?.file_name ?? null,
          file_type: document?.file_type ?? "note",
          source_type: document?.source_type ?? "personal_note",
          source_label: row.source_label,
          page_number: row.page_number,
          slide_number: row.slide_number,
          chunk_index: row.chunk_index,
          content: row.content,
          metadata: row.metadata,
          similarity,
        } satisfies DocumentChunkMatch;
      })
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, input.matchCount ?? 8),
  };
}

export function mapMatchToRetrievedSource(
  match: DocumentChunkMatch,
): RetrievedDocumentSource {
  const source = toDisplaySource(match.source_type);
  const location = match.slide_number
    ? `slide ${match.slide_number}`
    : match.page_number
      ? `p. ${match.page_number}`
      : `chunk ${match.chunk_index + 1}`;

  return {
    id: match.id,
    source,
    title: `${match.title} (${location})`,
    content: match.content,
    score: match.similarity,
    fileName: match.file_name,
    pageNumber: match.page_number,
    slideNumber: match.slide_number,
    chunkIndex: match.chunk_index,
  };
}
