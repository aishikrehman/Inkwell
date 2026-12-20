import { reactive } from 'vue';

export type ToastKind = 'success' | 'error' | 'info';
export interface Toast { id: number; kind: ToastKind; text: string; href?: string; link?: string }

export const toasts = reactive<Toast[]>([]);
let nextId = 1;

export function dismissToast(id: number): void {
  const i = toasts.findIndex((x) => x.id === id);
  if (i >= 0) toasts.splice(i, 1);
}

export function toast(kind: ToastKind, text: string, opts: { href?: string; link?: string; ms?: number } = {}): void {
  const id = nextId++;
  toasts.push({ id, kind, text, href: opts.href, link: opts.link });
  while (toasts.length > 4) toasts.shift();
  setTimeout(() => dismissToast(id), opts.ms ?? (kind === 'error' ? 7000 : 3500));
}

export function useToast() {
  return {
    success: (text: string, opts?: { href?: string; link?: string; ms?: number }) => toast('success', text, opts),
    error: (text: string, opts?: { href?: string; link?: string; ms?: number }) => toast('error', text, opts),
    info: (text: string, opts?: { href?: string; link?: string; ms?: number }) => toast('info', text, opts),
  };
}
