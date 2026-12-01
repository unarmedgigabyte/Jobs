export interface SupabaseWriteErrorLike {
  code?: string | null;
  message?: string | null;
}

export interface UsersUpsertClient {
  from(table: "users"): {
    upsert(
      values: { id: string; email: string },
      options?: { onConflict?: string }
    ): PromiseLike<{ error: SupabaseWriteErrorLike | null }>;
  };
}

export function isMissingUserForeignKeyError(
  error: SupabaseWriteErrorLike | null | undefined
): boolean {
  if (!error) return false;
  if (error.code === "23503") return true;
  const msg = (error.message ?? "").toLowerCase();
  return msg.includes("foreign key") && msg.includes("user");
}

/**
 * Executes a user-scoped database write without running a redundant speculative
 * `users.upsert()` on every click. If Postgres reports a missing `public.users`
 * foreign-key violation (SQLSTATE 23503), it upserts the `public.users` row once
 * and retries the write.
 */
export async function runWithMissingUserRowFallback<
  TResult extends { error: SupabaseWriteErrorLike | null },
>(
  supabase: UsersUpsertClient,
  user: { id: string; email?: string | null },
  write: () => PromiseLike<TResult> | Promise<TResult>
): Promise<{ result: TResult; userUpsertError: SupabaseWriteErrorLike | null }> {
  const first = await write();
  if (!isMissingUserForeignKeyError(first.error)) {
    return { result: first, userUpsertError: null };
  }

  const { error: userUpsertError } = await supabase
    .from("users")
    .upsert({ id: user.id, email: user.email ?? "" }, { onConflict: "id" });

  if (userUpsertError) {
    return { result: first, userUpsertError };
  }

  const retried = await write();
  return { result: retried, userUpsertError: null };
}

/**
 * Runs two independent user-scoped database writes in parallel without a speculative
 * `users.upsert()`. If either write fails with SQLSTATE 23503 (missing `public.users`
 * row), upserts `public.users` once and retries only the failed write(s) in parallel.
 */
export async function runPairWithMissingUserRowFallback<
  TA extends { error: SupabaseWriteErrorLike | null },
  TB extends { error: SupabaseWriteErrorLike | null },
>(
  supabase: UsersUpsertClient,
  user: { id: string; email?: string | null },
  writeA: () => PromiseLike<TA> | Promise<TA>,
  writeB: () => PromiseLike<TB> | Promise<TB>
): Promise<{
  first: TA;
  second: TB;
  userUpsertError: SupabaseWriteErrorLike | null;
}> {
  const [first, second] = await Promise.all([writeA(), writeB()]);
  const retryA = isMissingUserForeignKeyError(first.error);
  const retryB = isMissingUserForeignKeyError(second.error);

  if (!retryA && !retryB) {
    return { first, second, userUpsertError: null };
  }

  const { error: userUpsertError } = await supabase
    .from("users")
    .upsert({ id: user.id, email: user.email ?? "" }, { onConflict: "id" });

  if (userUpsertError) {
    return { first, second, userUpsertError };
  }

  const [retriedFirst, retriedSecond] = await Promise.all([
    retryA ? writeA() : Promise.resolve(first),
    retryB ? writeB() : Promise.resolve(second),
  ]);

  return { first: retriedFirst, second: retriedSecond, userUpsertError: null };
}
