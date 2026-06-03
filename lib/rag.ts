import OpenAI from "openai";
import { courseCorpus, type CourseChunk } from "./course-corpus";
import {
  mapMatchToRetrievedSource,
  searchDocumentChunks,
  type RetrievedDocumentSource,
} from "./document-store";

export type RetrievedSource =
  | RetrievedDocumentSource
  | (CourseChunk & { score: number });

let cachedCorpusEmbeddings: number[][] | null = null;

function cosineSimilarity(a: number[], b: number[]) {
  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }

  if (!normA || !normB) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

async function embed(openai: OpenAI, input: string[]) {
  const response = await openai.embeddings.create({
    model: process.env.OPENAI_EMBEDDING_MODEL ?? "text-embedding-3-small",
    input,
  });

  return response.data.map((item) => item.embedding);
}

async function retrieveLocalFallback(openai: OpenAI, question: string) {
  const queryEmbedding = (await embed(openai, [`질문: ${question}`]))[0];

  cachedCorpusEmbeddings ??= await embed(
    openai,
    courseCorpus.map(
      (chunk) => `${chunk.source} / ${chunk.title}\n${chunk.content}`,
    ),
  );

  return courseCorpus
    .map((chunk, index) => ({
      ...chunk,
      score: cosineSimilarity(queryEmbedding, cachedCorpusEmbeddings?.[index] ?? []),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);
}

export async function retrieveContext(openai: OpenAI, question: string) {
  const vectorResult = await searchDocumentChunks({
    openai,
    query: question,
    matchCount: 8,
  });

  const vectorSources = vectorResult.ok
    ? vectorResult.matches.map(mapMatchToRetrievedSource)
    : [];

  if (vectorSources.length > 0) {
    return vectorSources;
  }

  return retrieveLocalFallback(openai, question);
}

export function formatContextForPrompt(sources: RetrievedSource[]) {
  return sources
    .map((source, index) => {
      const location = "fileName" in source && source.fileName ? ` / ${source.fileName}` : "";
      return `[${index + 1}] [${source.source}] ${source.title}${location}\n${source.content}`;
    })
    .join("\n\n");
}
