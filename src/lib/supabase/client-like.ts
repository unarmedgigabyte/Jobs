import type { SupabaseClient } from "@supabase/supabase-js";
import type { CanonicalTableName, Database, TableInsert, TableRow, TableUpdate } from "@/lib/db-types";

export interface SupabaseAuthUserLike {
  id: string;
  email?: string | null;
  user_metadata?: Record<string, unknown>;
}

export interface SupabaseErrorLike {
  message: string;
  code?: string;
}

export interface SupabaseQueryResultLike<T> {
  data: T | null;
  error: SupabaseErrorLike | null;
}

export interface SupabaseQueryBuilderLike<TTable extends CanonicalTableName> {
  select: (columns?: string) => {
    eq: (column: string, value: unknown) => {
      maybeSingle: () => PromiseLike<SupabaseQueryResultLike<TableRow<TTable>>>;
      order?: (
        column: string,
        options?: { ascending?: boolean }
      ) => {
        limit: (count: number) => PromiseLike<SupabaseQueryResultLike<TableRow<TTable>[]>>;
      };
    };
  };
  upsert: (
    values: TableInsert<TTable> | TableInsert<TTable>[],
    options?: { onConflict?: string }
  ) => PromiseLike<SupabaseQueryResultLike<unknown>>;
  insert: (
    values: TableInsert<TTable> | TableInsert<TTable>[]
  ) => PromiseLike<SupabaseQueryResultLike<unknown>> & {
    select?: (columns?: string) => {
      single: () => PromiseLike<SupabaseQueryResultLike<TableRow<TTable>>>;
      maybeSingle: () => PromiseLike<SupabaseQueryResultLike<TableRow<TTable>>>;
    };
  };
  update: (values: TableUpdate<TTable>) => {
    eq: (column: string, value: unknown) => PromiseLike<SupabaseQueryResultLike<unknown>>;
  };
  delete: () => {
    eq: (column: string, value: unknown) => PromiseLike<SupabaseQueryResultLike<unknown>>;
  };
}

export interface SupabaseLikeClient {
  auth: {
    getUser: () => Promise<{
      data: { user: SupabaseAuthUserLike | null };
      error: unknown;
    }>;
    updateUser: (attributes: {
      email?: string;
      password?: string;
      data?: Record<string, unknown>;
    }) => Promise<{
      data: { user: SupabaseAuthUserLike | null };
      error: unknown;
    }>;
  };
  from: <TTable extends CanonicalTableName>(
    table: TTable
  ) => SupabaseQueryBuilderLike<TTable>;
}

export type ServerSupabaseClient = SupabaseClient<Database>;
