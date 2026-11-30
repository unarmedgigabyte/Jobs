declare module "react-dom" {
  import type { Key, ReactNode, ReactPortal } from "react";

  export type FormStatus =
    | {
        pending: true;
        data: FormData;
        method: string;
        action: string | ((formData: FormData) => void | Promise<void>);
      }
    | {
        pending: false;
        data: null;
        method: null;
        action: null;
      };

  export function useFormStatus(): FormStatus;
  export function flushSync<R>(fn: () => R): R;
  export function createPortal(
    children: ReactNode,
    container: Element | DocumentFragment,
    key?: Key | null
  ): ReactPortal;
}

declare module "react-dom/server" {
  import type { ReactNode } from "react";

  export function renderToStaticMarkup(element: ReactNode): string;
  export function renderToString(element: ReactNode): string;
}
