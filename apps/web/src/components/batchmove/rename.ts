export interface RenameRule { mode: 'prefix' | 'regex'; find: string; replace: string; ignoreCase: boolean }
export interface Renamed { from: string; to: string }

export function ruleError(rule: RenameRule): string {
  if (!rule.find) return 'Give the text to find.';
  if (rule.mode === 'regex') {
    if (rule.find.length > 300) return 'The pattern is too long.';
    try { new RegExp(rule.find, rule.ignoreCase ? 'iu' : 'u'); } catch (e) { return (e as Error).message; }
  }
  return '';
}

export function applyRule(titles: string[], rule: RenameRule): Renamed[] {
  if (ruleError(rule)) return [];
  const out: Renamed[] = [];
  if (rule.mode === 'prefix') {
    const low = rule.find.toLowerCase();
    for (const from of titles) {
      const hit = rule.ignoreCase ? from.toLowerCase().startsWith(low) : from.startsWith(rule.find);
      if (hit) out.push({ from, to: (rule.replace + from.slice(rule.find.length)).replace(/_/g, ' ').trim() });
    }
  } else {
    const re = new RegExp(rule.find, rule.ignoreCase ? 'iu' : 'u');
    for (const from of titles) if (re.test(from)) out.push({ from, to: from.replace(re, rule.replace).replace(/_/g, ' ').trim() });
  }
  return out.filter((r) => r.to && r.to !== r.from);
}
