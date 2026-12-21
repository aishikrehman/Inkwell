import vm from 'node:vm';
import { applyRules, type ApplyOptions, type ApplyResult, type Rule, type RuleHit } from './batchedit';
import { readPage } from './pages';
import type { SiteInfo } from './sites';

export function applyRulesLimited(text: string, rules: Rule[], opts: ApplyOptions = {}, timeoutMs = 3000): ApplyResult {
  const box = { run: () => applyRules(text, rules, opts), out: null as ApplyResult | null };
  try {
    vm.runInNewContext('box.out = box.run()', { box }, { timeout: timeoutMs });
  } catch (e) {
    if ((e as { code?: string })?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' || /timed out/i.test(String((e as Error)?.message))) throw new Error('The rules took too long on this page (a regular expression may be too slow).');
    throw e;
  }
  return box.out!;
}

export interface BatchPage { title: string; revid: number; timestamp: string; oldText: string; text: string; changed: boolean; hits: RuleHit[] }

export async function batchEditPage(site: SiteInfo, title: string, rules: Rule[]): Promise<BatchPage | null> {
  const page = await readPage(site, title);
  if (!page) return null;
  const r = applyRulesLimited(page.text, rules, { site });
  return { title: page.title, revid: page.revid, timestamp: page.timestamp, oldText: page.text, text: r.text, changed: r.changed, hits: r.hits };
}
