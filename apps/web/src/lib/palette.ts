import { ref } from 'vue';

export const paletteOpen = ref(false);
export const paletteQuery = ref('');

export function openPalette(query = ''): void {
  paletteQuery.value = query;
  paletteOpen.value = true;
}

export function closePalette(): void {
  paletteOpen.value = false;
}
