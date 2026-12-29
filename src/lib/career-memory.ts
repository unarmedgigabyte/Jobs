import type {
  Json,
  TableInsert,
  TableRow,
  TableUpdate,
} from "@/lib/db-types";
import { createClient, getRequestAuthUser } from "@/lib/supabase/server";
import { runWithMissingUserRowFallback } from "@/lib/supabase/user-row-fallback";
import {
  CareerMemoryValidationError,
  filterCareerMemories,
  mapCareerMemoryRow,
  validateCareerMemoryPayload,
  type CareerMemoryFilters,
  type CareerMemoryRecord,
  type CreateCareerMemoryInput,
  type UpdateCareerMemoryInput,
} from "@/lib/career-memory-types";

export * from "@/lib/career-memory-types";

export class CareerMemoryAuthError extends Error {
  constructor(message = "Authentication required to access Career Memory.") {
    super(message);
    this.name = "CareerMemoryAuthError";
  }
}

export class CareerMemoryNotFoundError extends Error {
  constructor(message = "Career Memory not found.") {
    super(message);
    this.name = "CareerMemoryNotFoundError";
  }
}

export class CareerMemoryPersistenceError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "CareerMemoryPersistenceError";
  }
}

interface SupabaseErrorLike {
  code?: string;
  message: string;
  details?: string | null;
  hint?: string | null;
}

interface SupabaseResultLike<T> {
  data: T | null;
  error: SupabaseErrorLike | null;
}

interface CareerMemoriesQueryBuilder
  extends PromiseLike<SupabaseResultLike<TableRow<"career_memories">[]>> {
  eq(column: string, value: unknown): CareerMemoriesQueryBuilder;
  in(column: string, values: unknown[]): CareerMemoriesQueryBuilder;
  order(
    column: string,
    options?: { ascending?: boolean; nullsFirst?: boolean }
  ): CareerMemoriesQueryBuilder;
  select(columns?: string): CareerMemoriesQueryBuilder;
  single(): PromiseLike<SupabaseResultLike<TableRow<"career_memories">>>;
  maybeSingle(): PromiseLike<SupabaseResultLike<TableRow<"career_memories">>>;
}

export interface CareerMemorySupabaseClient {
  auth: {
    getUser: () => Promise<{
      data: { user: { id: string; email?: string | null } | null };
      error: unknown;
    }>;
  };
  from(table: "users"): {
    upsert(
      values: TableInsert<"users"> | TableInsert<"users">[],
      options?: { onConflict?: string }
    ): PromiseLike<SupabaseResultLike<unknown>>;
  };
  from(table: "career_memories"): {
    select(columns?: string): CareerMemoriesQueryBuilder;
    insert(
      values: TableInsert<"career_memories"> | TableInsert<"career_memories">[]
    ): {
      select(columns?: string): {
        single(): PromiseLike<SupabaseResultLike<TableRow<"career_memories">>>;
      };
    };
    update(values: TableUpdate<"career_memories">): CareerMemoriesQueryBuilder;
    delete(): CareerMemoriesQueryBuilder;
  };
}

export interface CareerMemoryDeps {
  supabase?: CareerMemorySupabaseClient;
  user?: { id: string; email?: string | null };
}

export async function resolveCareerMemorySupabase(
  deps: CareerMemoryDeps = {}
): Promise<CareerMemorySupabaseClient> {
  if (deps.supabase) return deps.supabase;
  return (await createClient()) as unknown as CareerMemorySupabaseClient;
}

export async function requireCareerMemoryUser(
  supabase: CareerMemorySupabaseClient,
  preResolvedUser?: { id: string; email?: string | null }
): Promise<{ id: string; email: string | null }> {
  if (preResolvedUser) {
    return { id: preResolvedUser.id, email: preResolvedUser.email ?? null };
  }
  const {
    data: { user },
    error,
  } = await getRequestAuthUser(supabase);
  if (error || !user) {
    throw new CareerMemoryAuthError();
  }
  return { id: user.id, email: user.email ?? null };
}

export async function listCareerMemories(
  filters: CareerMemoryFilters = {},
  deps: CareerMemoryDeps = {}
): Promise<CareerMemoryRecord[]> {
  const supabase = await resolveCareerMemorySupabase(deps);
  const user = await requireCareerMemoryUser(supabase);

  let query = supabase
    .from("career_memories")
    .select("*")
    .eq("user_id", user.id);

  if (filters.kind) {
    query = query.eq("kind", filters.kind);
  }
  if (filters.status) {
    query = query.eq("status", filters.status);
  }

  const { data, error } = await query.order("updated_at", { ascending: false });
  if (error) {
    throw new CareerMemoryPersistenceError(
      `Failed to load Career Memories: ${error.message}`,
      { cause: error }
    );
  }

  const mapped = (data ?? []).map(mapCareerMemoryRow);
  return filterCareerMemories(mapped, {
    skill: filters.skill,
    search: filters.search,
  });
}

export async function getCareerMemoryById(
  id: string,
  deps: CareerMemoryDeps = {}
): Promise<CareerMemoryRecord> {
  const trimmedId = id.trim();
  if (!trimmedId) {
    throw new CareerMemoryNotFoundError();
  }

  const supabase = await resolveCareerMemorySupabase(deps);
  const user = await requireCareerMemoryUser(supabase);

  const { data, error } = await supabase
    .from("career_memories")
    .select("*")
    .eq("id", trimmedId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) {
    throw new CareerMemoryPersistenceError(
      `Failed to load Career Memory: ${error.message}`,
      { cause: error }
    );
  }
  if (!data) {
    throw new CareerMemoryNotFoundError();
  }
  return mapCareerMemoryRow(data);
}

export async function createCareerMemory(
  input: CreateCareerMemoryInput,
  deps: CareerMemoryDeps = {}
): Promise<CareerMemoryRecord> {
  const supabase = await resolveCareerMemorySupabase(deps);
  const user = await requireCareerMemoryUser(supabase, deps.user);
  const validated = validateCareerMemoryPayload(input);

  const insertPayload: TableInsert<"career_memories"> = {
    user_id: user.id,
    kind: validated.kind,
    title: validated.title,
    linked_company: validated.linkedCompany,
    linked_role: validated.linkedRole,
    context: validated.context,
    actions_and_decisions: validated.actionsAndDecisions,
    question_prompt: validated.questionPrompt,
    answer: validated.answer,
    verified_metrics: validated.verifiedMetrics as unknown as Json,
    skills: validated.skills,
    provenance: validated.provenance,
    status: validated.status,
  };

  const { result, userUpsertError } = await runWithMissingUserRowFallback(
    supabase,
    user,
    () =>
      supabase
        .from("career_memories")
        .insert(insertPayload)
        .select("*")
        .single()
  );

  if (userUpsertError) {
    throw new CareerMemoryPersistenceError(
      `Failed to prepare user record: ${userUpsertError.message}`,
      { cause: userUpsertError }
    );
  }
  if (result.error || !result.data) {
    throw new CareerMemoryPersistenceError(
      `Failed to create Career Memory: ${result.error?.message ?? "Unknown error"}`,
      { cause: result.error }
    );
  }

  return mapCareerMemoryRow(result.data);
}

export async function updateCareerMemory(
  id: string,
  patch: UpdateCareerMemoryInput,
  deps: CareerMemoryDeps = {}
): Promise<CareerMemoryRecord> {
  const trimmedId = id.trim();
  if (!trimmedId) {
    throw new CareerMemoryNotFoundError();
  }

  const supabase = await resolveCareerMemorySupabase(deps);
  const user = await requireCareerMemoryUser(supabase);

  const { data: existingRow, error: fetchError } = await supabase
    .from("career_memories")
    .select("*")
    .eq("id", trimmedId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (fetchError) {
    throw new CareerMemoryPersistenceError(
      `Failed to load Career Memory: ${fetchError.message}`,
      { cause: fetchError }
    );
  }
  if (!existingRow) {
    throw new CareerMemoryNotFoundError();
  }

  const existing = mapCareerMemoryRow(existingRow);

  const nextSummary =
    patch.summary !== undefined
      ? patch.summary
      : patch.context !== undefined
        ? patch.context
        : existing.summary ?? existing.context;

  const nextExtraNotes =
    patch.extraNotes !== undefined
      ? patch.extraNotes
      : patch.extra_notes !== undefined
        ? patch.extra_notes
        : patch.actionsAndDecisions !== undefined
          ? patch.actionsAndDecisions
          : existing.extraNotes ?? existing.actionsAndDecisions;

  const nextMetrics =
    patch.metrics !== undefined
      ? patch.metrics
      : patch.verifiedMetrics !== undefined
        ? patch.verifiedMetrics
        : existing.metrics ?? existing.verifiedMetrics;

  const hasExplicitSkillsPatch = patch.skills !== undefined;
  const shouldAutoExtract =
    patch.autoExtractSkills !== undefined
      ? patch.autoExtractSkills
      : !hasExplicitSkillsPatch;

  const mergedInput: CreateCareerMemoryInput = {
    kind: patch.kind !== undefined ? patch.kind : existing.kind,
    title: patch.title !== undefined ? patch.title : existing.title,
    linkedCompany:
      patch.linkedCompany !== undefined
        ? patch.linkedCompany
        : existing.linkedCompany,
    linkedRole:
      patch.linkedRole !== undefined ? patch.linkedRole : existing.linkedRole,
    summary: nextSummary,
    metrics: nextMetrics,
    extraNotes: nextExtraNotes,
    questionPrompt:
      patch.questionPrompt !== undefined
        ? patch.questionPrompt
        : existing.questionPrompt,
    answer: patch.answer !== undefined ? patch.answer : existing.answer,
    skills: hasExplicitSkillsPatch ? patch.skills : existing.skills,
    autoExtractSkills: shouldAutoExtract,
    provenance:
      patch.provenance !== undefined ? patch.provenance : existing.provenance,
    status: patch.status !== undefined ? patch.status : existing.status,
  };

  const validated = validateCareerMemoryPayload(mergedInput);

  const updatePayload: TableUpdate<"career_memories"> = {
    kind: validated.kind,
    title: validated.title,
    linked_company: validated.linkedCompany,
    linked_role: validated.linkedRole,
    context: validated.context,
    actions_and_decisions: validated.actionsAndDecisions,
    question_prompt: validated.questionPrompt,
    answer: validated.answer,
    verified_metrics: validated.verifiedMetrics as unknown as Json,
    skills: validated.skills,
    provenance: validated.provenance,
    status: validated.status,
  };

  const { data: updatedRow, error: updateError } = await supabase
    .from("career_memories")
    .update(updatePayload)
    .eq("id", trimmedId)
    .eq("user_id", user.id)
    .select("*")
    .maybeSingle();

  if (updateError) {
    throw new CareerMemoryPersistenceError(
      `Failed to update Career Memory: ${updateError.message}`,
      { cause: updateError }
    );
  }
  if (!updatedRow) {
    throw new CareerMemoryNotFoundError();
  }

  return mapCareerMemoryRow(updatedRow);
}

export async function deleteCareerMemory(
  id: string,
  deps: CareerMemoryDeps = {}
): Promise<{ deletedId: string }> {
  const trimmedId = id.trim();
  if (!trimmedId) {
    throw new CareerMemoryNotFoundError();
  }

  const supabase = await resolveCareerMemorySupabase(deps);
  const user = await requireCareerMemoryUser(supabase);

  const { data: deletedRows, error } = await supabase
    .from("career_memories")
    .delete()
    .eq("id", trimmedId)
    .eq("user_id", user.id)
    .select("id");

  if (error) {
    throw new CareerMemoryPersistenceError(
      `Failed to delete Career Memory: ${error.message}`,
      { cause: error }
    );
  }
  if (!deletedRows || deletedRows.length === 0) {
    throw new CareerMemoryNotFoundError();
  }

  return { deletedId: trimmedId };
}

export interface BatchVerifyCareerMemoriesResult {
  verifiedCount: number;
  alreadyVerifiedCount: number;
  memories: CareerMemoryRecord[];
}

export async function verifyCareerMemoriesBatch(
  ids: unknown,
  deps: CareerMemoryDeps = {}
): Promise<BatchVerifyCareerMemoriesResult> {
  const supabase = await resolveCareerMemorySupabase(deps);
  const user = await requireCareerMemoryUser(supabase);

  if (!Array.isArray(ids) || ids.length === 0) {
    throw new CareerMemoryValidationError(
      "ids must be a non-empty array of Career Memory IDs."
    );
  }

  const uniqueIds: string[] = [];
  const seen = new Set<string>();
  for (const rawId of ids) {
    if (typeof rawId !== "string" || !rawId.trim()) {
      throw new CareerMemoryValidationError(
        "Every ID in ids must be a non-empty string."
      );
    }
    const trimmed = rawId.trim();
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      uniqueIds.push(trimmed);
    }
  }

  // Verify every requested ID belongs to the authenticated user before mutating anything
  const { data: ownedRows, error: fetchError } = await supabase
    .from("career_memories")
    .select("*")
    .eq("user_id", user.id)
    .in("id", uniqueIds);

  if (fetchError) {
    throw new CareerMemoryPersistenceError(
      `Failed to verify Career Memories: ${fetchError.message}`,
      { cause: fetchError }
    );
  }

  const ownedList = ownedRows ?? [];
  if (ownedList.length !== uniqueIds.length) {
    throw new CareerMemoryNotFoundError(
      "One or more Career Memories were not found."
    );
  }

  const draftIds = ownedList
    .filter((row) => row.status === "draft")
    .map((row) => row.id);
  const alreadyVerifiedRows = ownedList.filter(
    (row) => row.status === "verified"
  );

  if (draftIds.length === 0) {
    return {
      verifiedCount: 0,
      alreadyVerifiedCount: alreadyVerifiedRows.length,
      memories: alreadyVerifiedRows.map(mapCareerMemoryRow),
    };
  }

  // Single atomic UPDATE promotes all selected drafts for this user together
  const { data: promotedRows, error: updateError } = await supabase
    .from("career_memories")
    .update({ status: "verified" })
    .eq("user_id", user.id)
    .in("id", draftIds)
    .select("*");

  if (updateError) {
    throw new CareerMemoryPersistenceError(
      `Failed to verify Career Memories: ${updateError.message}`,
      { cause: updateError }
    );
  }

  const promoted = (promotedRows ?? []).map(mapCareerMemoryRow);
  const promotedById = new Map(promoted.map((m) => [m.id, m]));
  const combined = ownedList.map((row) =>
    promotedById.get(row.id) ?? mapCareerMemoryRow(row)
  );

  return {
    verifiedCount: promoted.length,
    alreadyVerifiedCount: alreadyVerifiedRows.length,
    memories: combined,
  };
}
