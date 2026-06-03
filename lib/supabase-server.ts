import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export type PhilosophyNote = {
  id: string;
  title: string;
  content: string;
  tags: string[] | null;
  source: "내 노트";
  created_at: string;
};

let cachedClient: SupabaseClient | null = null;

export function getSupabaseServerClient() {
  const url = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    return null;
  }

  cachedClient ??= createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  return cachedClient;
}

export async function saveNote(input: {
  title: string;
  content: string;
  tags?: string[];
}) {
  const supabase = getSupabaseServerClient();

  if (!supabase) {
    return {
      ok: false,
      message:
        "Supabase 환경변수가 없어 노트를 저장하지 못했습니다. SUPABASE_URL과 SUPABASE_SERVICE_ROLE_KEY를 설정하세요.",
    };
  }

  const { data, error } = await supabase
    .from("philosophy_notes")
    .insert({
      title: input.title,
      content: input.content,
      tags: input.tags ?? [],
      source: "내 노트",
    })
    .select("id,title,content,tags,source,created_at")
    .single<PhilosophyNote>();

  if (error) {
    return { ok: false, message: error.message };
  }

  return { ok: true, note: data };
}

export async function listNotes(input: { query?: string; limit?: number } = {}) {
  const supabase = getSupabaseServerClient();

  if (!supabase) {
    return {
      ok: false,
      message:
        "Supabase 환경변수가 없어 노트를 조회하지 못했습니다. SUPABASE_URL과 SUPABASE_SERVICE_ROLE_KEY를 설정하세요.",
      notes: [] as PhilosophyNote[],
    };
  }

  const limit = Math.min(Math.max(input.limit ?? 5, 1), 20);
  let query = supabase
    .from("philosophy_notes")
    .select("id,title,content,tags,source,created_at")
    .order("created_at", { ascending: false })
    .limit(limit);

  if (input.query?.trim()) {
    const safeQuery = input.query.trim().replaceAll("%", "");
    query = query.or(`title.ilike.%${safeQuery}%,content.ilike.%${safeQuery}%`);
  }

  const { data, error } = await query.returns<PhilosophyNote[]>();

  if (error) {
    return { ok: false, message: error.message, notes: [] as PhilosophyNote[] };
  }

  return { ok: true, notes: data ?? [] };
}
