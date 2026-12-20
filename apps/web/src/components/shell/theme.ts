import { ref, watch } from 'vue';

export type Theme = 'auto' | 'light' | 'dark';
const KEY = 'wi-theme';

function read(): Theme {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

export const theme = ref<Theme>(read());

watch(theme, (v) => {
  const html = document.documentElement;
  html.classList.remove('z-theme-light', 'z-theme-dark');
  if (v !== 'auto') html.classList.add(`z-theme-${v}`);
  try {
    if (v === 'auto') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, v);
  } catch {}
});

const WIDE_KEY = 'wi-wide';

function readWide(): boolean {
  try {
    return localStorage.getItem(WIDE_KEY) === '1';
  } catch {
    return false;
  }
}

export const wide = ref<boolean>(readWide());

watch(wide, (v) => {
  document.documentElement.classList.toggle('wi-wide', v);
  try {
    if (v) localStorage.setItem(WIDE_KEY, '1');
    else localStorage.removeItem(WIDE_KEY);
  } catch {}
});
