type Kind = 'para' | 'line' | 'danda' | 'stop' | 'comma' | 'question' | 'heading' | 'link' | 'bold';

const WORDS: Record<string, Partial<Record<Kind, string[]>>> = {
  en: { para: ['new paragraph'], line: ['new line'], stop: ['full stop', 'period'], comma: ['comma'], question: ['question mark'], heading: ['heading'], link: ['link'], bold: ['bold'] },
  bn: { para: ['নতুন অনুচ্ছেদ'], line: ['নতুন লাইন'], danda: ['দাঁড়ি', 'দাড়ি'], comma: ['কমা'], question: ['প্রশ্নবোধক চিহ্ন', 'প্রশ্নচিহ্ন'], heading: ['শিরোনাম'], link: ['লিংক', 'লিঙ্ক'], bold: ['বোল্ড'] },
};
const END: Record<string, string[]> = { en: ['end'], bn: ['শেষ'] };
const PUNCT: Partial<Record<Kind, string>> = { danda: '।', stop: '.', comma: ',', question: '?' };

export const VOICE_LANGS: [string, string][] = [
  ['bn-BD', 'বাংলা (বাংলাদেশ)'], ['bn-IN', 'বাংলা (ভারত)'], ['en-US', 'English (US)'], ['en-GB', 'English (UK)'], ['en-IN', 'English (India)'],
  ['hi-IN', 'हिन्दी'], ['ur-PK', 'اردو'], ['ar-SA', 'العربية'], ['ta-IN', 'தமிழ்'], ['te-IN', 'తెలుగు'], ['mr-IN', 'मराठी'], ['gu-IN', 'ગુજરાતી'],
  ['kn-IN', 'ಕನ್ನಡ'], ['ml-IN', 'മലയാളം'], ['ne-NP', 'नेपाली'], ['as-IN', 'অসমীয়া'], ['es-ES', 'Español'], ['fr-FR', 'Français'], ['de-DE', 'Deutsch'],
  ['pt-BR', 'Português'], ['id-ID', 'Bahasa Indonesia'], ['ja-JP', '日本語'], ['zh-CN', '中文'],
];

export function voiceCommands(lang: string): [string, string][] {
  const w = WORDS[lang.split('-')[0]];
  if (!w) return [];
  const show: Record<Kind, string> = { para: '¶', line: '↵', danda: '।', stop: '.', comma: ',', question: '?', heading: '== … ==', link: '[[…]]', bold: "'''…'''" };
  return (Object.keys(w) as Kind[]).map((k) => [w[k]!.join(' / '), show[k]]);
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function voiceToWikitext(input: string, lang: string): string {
  const base = lang.split('-')[0];
  const words = WORDS[base];
  const text = input.normalize('NFC');
  if (!words) return text.trim();
  const byWord = new Map<string, Kind | 'end'>();
  for (const [k, list] of Object.entries(words)) for (const w of list || []) byWord.set(w.normalize('NFC').toLowerCase(), k as Kind);
  for (const w of END[base] || []) byWord.set(w.normalize('NFC').toLowerCase(), 'end');
  const all = [...byWord.keys()].sort((a, b) => b.length - a.length);
  const re = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(${all.map((w) => esc(w).replace(/ /g, '\\s+')).join('|')})(?![\\p{L}\\p{M}\\p{N}])`, 'giu');
  let out = '';
  let pending: Kind | null = null;
  let arg = '';
  const put = (piece: string) => { const p = piece.trim(); if (p) out += out && !/\s$/.test(out) ? ` ${p}` : p; };
  const flush = () => {
    const a = arg.trim();
    if (pending && a) {
      if (pending === 'heading') out = `${out.replace(/[ \t]+$/, '')}${out && !out.endsWith('\n') ? '\n' : ''}== ${a} ==\n`;
      else put(pending === 'link' ? `[[${a}]]` : `'''${a}'''`);
    }
    pending = null;
    arg = '';
  };
  const plain = (s: string) => { if (pending) arg += ` ${s}`; else put(s); };
  let pos = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    plain(text.slice(pos, m.index));
    pos = m.index + m[0].length;
    const kind = byWord.get(m[1].toLowerCase().replace(/\s+/g, ' '))!;
    if (kind === 'end') { if (!pending) put(m[1]); flush(); continue; }
    flush();
    if (kind === 'heading' || kind === 'link' || kind === 'bold') pending = kind;
    else if (kind === 'para') out = `${out.replace(/[ \t]+$/, '')}\n\n`;
    else if (kind === 'line') out = `${out.replace(/[ \t]+$/, '')}\n`;
    else if (PUNCT[kind]) out = `${out.replace(/[ \t]+$/, '')}${PUNCT[kind]}`;
  }
  plain(text.slice(pos));
  flush();
  return out;
}

export function joinVoice(existing: string, piece: string): string {
  if (!piece) return existing;
  if (!existing || /\s$/.test(existing) || /^[\s।.,?!:;]/.test(piece)) return existing + piece;
  return `${existing} ${piece}`;
}

export const speechSupported = () => typeof window !== 'undefined' && Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
