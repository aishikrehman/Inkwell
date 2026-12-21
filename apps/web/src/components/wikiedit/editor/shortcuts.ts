export type ShortcutGroup = 'Edit' | 'Find' | 'Navigate' | 'Format' | 'View' | 'Insert' | 'Visual editing';

export interface Shortcut { keys: string; label: string; group: ShortcutGroup }

export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);

export const GROUPS: { id: ShortcutGroup; icon: string }[] = [
  { id: 'Edit', icon: 'pencil' },
  { id: 'Format', icon: 'typography' },
  { id: 'Insert', icon: 'square-plus' },
  { id: 'Visual editing', icon: 'eye-edit' },
  { id: 'Find', icon: 'search' },
  { id: 'Navigate', icon: 'route' },
  { id: 'View', icon: 'layout' },
];

const MAC: Record<string, string> = { Mod: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Enter: '↩', Backspace: '⌫', Delete: '⌦', Esc: 'Esc' };
const PC: Record<string, string> = { Mod: 'Ctrl', Ctrl: 'Ctrl', Alt: 'Alt', Shift: 'Shift', Enter: 'Enter', Backspace: 'Backspace', Delete: 'Del', Esc: 'Esc' };
const ARROWS: Record<string, string> = { Up: '↑', Down: '↓', Left: '←', Right: '→' };

export function keyLabel(spec: string, mac = IS_MAC): string {
  const names = mac ? MAC : PC;
  return spec.split(' / ').map((combo) => {
    const parts = combo.split(/\+(?=.)/).map((p) => names[p] ?? ARROWS[p] ?? p);
    return parts.join(mac ? '' : '+');
  }).join(' / ');
}

const RAW: { keys: string; label: string; group: ShortcutGroup }[] = [
  { keys: 'Mod+Z', label: 'Undo', group: 'Edit' },
  { keys: IS_MAC ? 'Mod+Shift+Z' : 'Mod+Y', label: 'Redo', group: 'Edit' },
  { keys: 'Mod+A', label: 'Select all', group: 'Edit' },
  { keys: 'Mod+D', label: 'Select the next match', group: 'Edit' },
  { keys: 'Mod+Shift+L', label: 'Select every match', group: 'Edit' },
  { keys: 'Alt+Click', label: 'Add a cursor', group: 'Edit' },
  { keys: 'Alt+Shift+Up / Alt+Shift+Down', label: 'Add a cursor above or below', group: 'Edit' },
  { keys: 'Alt+Drag', label: 'Column selection', group: 'Edit' },
  { keys: 'Esc', label: 'Back to one cursor', group: 'Edit' },
  { keys: 'Alt+Up / Alt+Down', label: 'Move line up or down', group: 'Edit' },
  { keys: 'Mod+Shift+K', label: 'Delete line', group: 'Edit' },
  { keys: 'Mod+/', label: 'Comment out', group: 'Edit' },
  { keys: 'Mod+] / Mod+[', label: 'Indent or outdent', group: 'Edit' },
  { keys: 'Mod+Space', label: 'Show suggestions', group: 'Edit' },
  { keys: 'Tab / Shift+Tab', label: 'Accept a suggestion, then next or previous field', group: 'Edit' },

  { keys: 'Mod+B', label: 'Bold', group: 'Format' },
  { keys: 'Mod+I', label: 'Italic', group: 'Format' },
  { keys: 'Mod+2 / Mod+3 / Mod+4', label: 'Heading level 2, 3 or 4', group: 'Format' },
  { keys: 'Mod+0', label: 'Plain paragraph', group: 'Format' },

  { keys: 'Mod+U', label: 'Underline', group: 'Visual editing' },
  { keys: 'Mod+Shift+5', label: 'Strikethrough', group: 'Visual editing' },
  { keys: 'Mod+, / Mod+.', label: 'Subscript or superscript', group: 'Visual editing' },
  { keys: 'Mod+Shift+6', label: 'Code', group: 'Visual editing' },
  { keys: 'Mod+\\ / Mod+M', label: 'Clear formatting', group: 'Visual editing' },
  { keys: 'Mod+5 / Mod+6', label: 'Heading level 5 or 6', group: 'Visual editing' },
  { keys: 'Mod+7 / Mod+8', label: 'Preformatted or quote', group: 'Visual editing' },
  { keys: 'Mod+K', label: 'Link', group: 'Visual editing' },
  { keys: 'Mod+Shift+K', label: 'Reference', group: 'Visual editing' },
  { keys: 'Mod+Shift+V', label: 'Paste as plain text', group: 'Visual editing' },
  { keys: 'Tab / Shift+Tab', label: 'Indent or outdent a list item', group: 'Visual editing' },
  { keys: '== / === / * / #', label: 'Type at the start of a line, then a space: heading or list', group: 'Visual editing' },
  { keys: '[[ / {{ / ~~~~', label: 'Type to add a link, a template or your signature', group: 'Visual editing' },


  { keys: 'Mod+F', label: 'Find', group: 'Find' },
  { keys: 'Mod+H', label: 'Find and replace', group: 'Find' },
  { keys: 'Enter / Shift+Enter', label: 'Next or previous match', group: 'Find' },
  { keys: 'Mod+Alt+Enter', label: 'Replace all', group: 'Find' },

  { keys: 'Mod+G', label: 'Go to line', group: 'Navigate' },
  { keys: 'Mod+Shift+O', label: 'Go to section', group: 'Navigate' },
  { keys: 'Mod+Shift+F', label: 'Search pages', group: 'Navigate' },
  { keys: 'Mod+Shift+\\', label: 'Go to the matching bracket', group: 'Navigate' },
  { keys: 'Mod+Home / Mod+End', label: 'Start or end of the page', group: 'Navigate' },
  { keys: 'Mod+Shift+[ / Mod+Shift+]', label: 'Fold or unfold here', group: 'Navigate' },
  { keys: 'Mod+Alt+[ / Mod+Alt+]', label: 'Fold or unfold all', group: 'Navigate' },

  { keys: 'F1 / Mod+Shift+P', label: 'Editor commands', group: 'View' },
  { keys: 'Mod+Alt+1', label: 'Source mode', group: 'View' },
  { keys: 'Mod+Alt+2', label: 'Visual mode', group: 'View' },
  { keys: 'Mod+Alt+3', label: 'Split mode', group: 'View' },
  { keys: 'Alt+Shift+P', label: 'Preview', group: 'View' },
  { keys: 'Mod+Shift+D', label: 'Show changes', group: 'View' },
  { keys: 'Mod+S', label: 'Save', group: 'View' },
  { keys: 'Mod+Shift+/', label: 'Keyboard shortcuts', group: 'View' },
];

export const SHORTCUTS: Shortcut[] = RAW.map((s) => ({ ...s, keys: keyLabel(s.keys) }));

export function isPaletteKey(e: KeyboardEvent): boolean {
  return e.key === 'F1' || ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p');
}

export function isShortcutsKey(e: KeyboardEvent): boolean {
  return (e.ctrlKey || e.metaKey) && !e.altKey && (e.key === '?' || (e.shiftKey && e.key === '/'));
}

export function fuzzy(q: string, text: string): number {
  const s = q.trim().toLowerCase();
  if (!s) return 1;
  const h = text.toLowerCase();
  if (h.startsWith(s)) return 100;
  const at = h.indexOf(s);
  if (at >= 0) return 80 - Math.min(at, 30);
  if (s.split(/\s+/).every((w) => h.includes(w))) return 40;
  let i = 0;
  let run = 0;
  let score = 0;
  for (const ch of h) {
    if (ch === s[i]) { i++; run++; score += run; } else run = 0;
    if (i === s.length) return Math.min(30, 1 + score);
  }
  return 0;
}
