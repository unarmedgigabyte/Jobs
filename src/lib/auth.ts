// Plain constant only — this file is imported by middleware.ts, which runs
// on the Edge runtime and can't load Server Actions or Node-only code.
// The actual login/logout logic lives in auth-actions.ts.
export const SESSION_COOKIE = "signal_session";
