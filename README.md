# Mind Philosophy Tutor

심리철학 강의 실습용 `LLM API + RAG + Tool Calling + Supabase` 챗봇 MVP입니다.

## 구현된 기능

- OpenAI Chat Completions API로 한국어 튜터 답변 생성
- OpenAI Embeddings API로 자료 chunk 임베딩 생성
- Supabase `documents`, `document_chunks`에 자료와 embedding 저장
- Supabase `match_document_chunks` RPC 우선 검색, 작은 MVP 데이터셋에서는 서버 코사인 검색 fallback
- 답변에서 `[PPT]`, `[논문]`, `[강의 필기]`, `[내 노트]`, `[일반 설명]` 출처 구분
- OpenAI Tool Calling으로 `save_note`, `list_notes` 실행
- 화면에서 텍스트 노트/자료 직접 추가 가능
- PDF 업로드, 페이지별 텍스트 추출, 페이지 번호 기반 chunk 저장 가능
- Next.js App Router 기반 Vercel 배포 가능

## 빠른 실행

```bash
npm install
cp .env.example .env.local
npm run dev
```

브라우저에서 [http://localhost:3000](http://localhost:3000)을 엽니다.

## 환경변수

`.env.local` 또는 Vercel Project Settings에 아래 값을 설정합니다.

```bash
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-4.1-mini
OPENAI_EMBEDDING_MODEL=text-embedding-3-small
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_ROLE_KEY=sb_secret_...
```

`SUPABASE_SERVICE_ROLE_KEY`는 서버 라우트에서만 사용합니다. 브라우저 코드에 노출하지 마세요.

## Supabase 설정

Supabase SQL Editor에서 `supabase/schema.sql` 내용을 실행합니다.

핵심 구조는 다음과 같습니다.

- `documents`: 업로드/입력한 PPT, 논문, 강의 필기, 개인 노트의 문서 단위 metadata
- `document_chunks`: 페이지/슬라이드/chunk 단위 텍스트와 `vector(1536)` embedding
- `match_document_chunks`: 질문 embedding과 가까운 chunk를 찾는 pgvector 검색 함수

## 실습 시나리오

1. 오른쪽 `노트/PDF 추가` 영역에 텍스트 노트를 입력하거나 PDF를 선택합니다.
2. `RAG 자료로 저장` 또는 `PDF를 RAG 자료로 저장` 버튼을 누릅니다.
3. 저장 완료 메시지에서 페이지 수와 chunk 수를 확인합니다.
4. 저장한 내용과 관련된 질문을 채팅에 입력합니다.
5. 오른쪽 `검색된 근거` 패널에 `[논문] 파일명 · p. 1`, `[내 노트] chunk 1` 같은 출처가 표시되는지 확인합니다.
6. `방금 설명을 노트로 저장해줘`처럼 말하면 OpenAI Tool Calling이 `save_note`를 호출합니다.

## PDF 업로드 주의사항

- MVP 기준 PDF 크기는 10MB 이하로 제한합니다.
- 텍스트형 PDF는 페이지별 추출이 됩니다.
- 스캔 이미지 PDF는 아직 OCR이 없어 텍스트 추출이 되지 않을 수 있습니다.
- PDF는 `source_type='paper'`, `file_type='pdf'`로 저장되며 답변 출처에는 `[논문]`으로 표시됩니다.

## Vercel 배포

1. GitHub에 프로젝트를 push합니다.
2. Vercel에서 새 프로젝트로 import합니다.
3. Environment Variables에 `.env.example`의 값을 추가합니다.
4. Build Command는 `npm run build`, Output은 Next.js 기본값을 사용합니다.
5. 배포 후 `/` 화면에서 위 실습 시나리오를 실행합니다.

## 파일 구조

- `app/page.tsx`: 채팅 UI, 자료 추가 UI, PDF 업로드 UI, RAG 출처/tool call 결과 패널
- `app/api/chat/route.ts`: OpenAI 호출, RAG 검색, tool calling 실행
- `app/api/documents/route.ts`: 직접 입력한 텍스트 자료 저장 API
- `app/api/documents/pdf/route.ts`: PDF 업로드, 페이지별 텍스트 추출, embedding 저장 API
- `lib/document-store.ts`: chunking, embedding 생성, Supabase 저장/검색
- `lib/rag.ts`: RAG 검색 orchestration과 프롬프트 컨텍스트 구성
- `lib/supabase-server.ts`: Supabase 서버 클라이언트
- `supabase/schema.sql`: Supabase pgvector 테이블/함수 SQL
