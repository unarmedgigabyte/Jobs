declare module "react-dom" {
  import type { Key, ReactNode, ReactPortal } from "react";

  export function createPortal(
    children: ReactNode,
    container: Element | DocumentFragment,
    key?: Key | null
  ): ReactPortal;

  export function flushSync<R>(fn: () => R): R;

  export interface FormStatusNotPending {
    pending: false;
    data: null;
    method: null;
    action: null;
  }

  export interface FormStatusPending {
    pending: true;
    data: FormData;
    method: string;
    action: string | ((formData: FormData) => void | Promise<void>);
  }

  export type FormStatus = FormStatusPending | FormStatusNotPending;

  export function useFormStatus(): FormStatus;
}
