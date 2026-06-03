create extension if not exists vector;

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  file_name text,
  file_type text not null check (file_type in ('pptx', 'pdf', 'note', 'text')),
  source_type text not null check (source_type in ('ppt', 'paper', 'lecture_note', 'personal_note')),
  created_at timestamptz not null default now()
);

create table if not exists public.document_chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  source_label text not null,
  page_number integer,
  slide_number integer,
  chunk_index integer not null default 0,
  content text not null,
  embedding vector(1536),
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create index if not exists documents_created_at_idx
  on public.documents (created_at desc);

create index if not exists document_chunks_document_id_idx
  on public.document_chunks (document_id);

create index if not exists document_chunks_source_label_idx
  on public.document_chunks (source_label);

create index if not exists document_chunks_embedding_idx
  on public.document_chunks
  using ivfflat (embedding vector_cosine_ops)
  with (lists = 100);

create or replace function public.match_document_chunks (
  query_embedding vector(1536),
  match_count int default 6
)
returns table (
  id uuid,
  document_id uuid,
  title text,
  file_name text,
  file_type text,
  source_type text,
  source_label text,
  page_number integer,
  slide_number integer,
  chunk_index integer,
  content text,
  metadata jsonb,
  similarity float
)
language sql stable
as $$
  select
    dc.id,
    dc.document_id,
    d.title,
    d.file_name,
    d.file_type,
    d.source_type,
    dc.source_label,
    dc.page_number,
    dc.slide_number,
    dc.chunk_index,
    dc.content,
    dc.metadata,
    1 - (dc.embedding <=> query_embedding) as similarity
  from public.document_chunks dc
  join public.documents d on d.id = dc.document_id
  where dc.embedding is not null
  order by dc.embedding <=> query_embedding
  limit match_count;
$$;
