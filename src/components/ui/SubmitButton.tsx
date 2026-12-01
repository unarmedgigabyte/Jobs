"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";
import { useFormStatus } from "react-dom";

export interface SubmitButtonStateInput {
  pending: boolean;
  disabled?: boolean;
  pendingText?: string;
}

export interface SubmitButtonState {
  isDisabled: boolean;
  showSpinner: boolean;
  ariaBusy: true | undefined;
  usePendingText: boolean;
}

export function resolveSubmitButtonState(
  input: SubmitButtonStateInput
): SubmitButtonState {
  const pending = Boolean(input.pending);
  return {
    isDisabled: Boolean(input.disabled || pending),
    showSpinner: pending,
    ariaBusy: pending ? true : undefined,
    usePendingText: Boolean(pending && input.pendingText && input.pendingText.trim()),
  };
}

export interface SubmitButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> {
  children: ReactNode;
  pendingText?: string;
  spinnerClassName?: string;
}

function LoadingSpinner({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 animate-spin ${className}`}
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        stroke="currentColor"
        strokeWidth="2.5"
        className="opacity-25"
      />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        className="opacity-90"
      />
    </svg>
  );
}

export function SubmitButton({
  children,
  pendingText,
  disabled,
  className = "",
  spinnerClassName,
  ...rest
}: SubmitButtonProps) {
  const { pending } = useFormStatus();
  const state = resolveSubmitButtonState({ pending, disabled, pendingText });

  const disabledClasses =
    "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-70";
  const mergedClassName = className ? `${className} ${disabledClasses}` : disabledClasses;

  return (
    <button
      type="submit"
      disabled={state.isDisabled}
      aria-busy={state.ariaBusy}
      className={mergedClassName}
      {...rest}
    >
      {state.showSpinner && <LoadingSpinner className={spinnerClassName} />}
      {state.usePendingText ? <span>{pendingText}</span> : children}
    </button>
  );
}
