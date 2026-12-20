import { ref } from 'vue';
import type { Boot } from '@wi/shared';
import { boot, get, loginNeeded, post } from './api';
import { applyLang } from './i18n';

export const bootReady = ref(false);
export const bootError = ref('');

export async function loadBoot(): Promise<void> {
  bootError.value = '';
  try {
    const b = await get<Boot>('/api/boot');
    Object.assign(boot, b);
    applyLang(b.lang);
    loginNeeded.value = false;
  } catch (e) {
    bootError.value = e instanceof Error ? e.message : String(e);
  } finally {
    bootReady.value = true;
  }
}

export async function logout(): Promise<void> {
  try {
    await post('/logout');
  } catch {}
  await loadBoot();
}
