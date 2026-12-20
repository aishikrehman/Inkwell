import { onActivated, onBeforeUnmount, onDeactivated, onMounted } from 'vue';

export function typing(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return el.isContentEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export function usePlainKeys(map: Record<string, () => void>, active: () => boolean): void {
  const onKey = (e: KeyboardEvent) => {
    if (!active() || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    if (document.querySelector('dialog[open]')) return;
    const k = e.key === 'Escape' ? 'Escape' : e.key.toLowerCase();
    const fn = map[k];
    if (!fn) return;
    if (typing(e)) return;
    e.preventDefault();
    fn();
  };
  const on = () => window.addEventListener('keydown', onKey);
  const off = () => window.removeEventListener('keydown', onKey);
  onMounted(on);
  onActivated(on);
  onDeactivated(off);
  onBeforeUnmount(off);
}
