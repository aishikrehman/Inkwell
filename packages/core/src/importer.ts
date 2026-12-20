import type { AnalyzeResult, MtEngine } from '@wi/shared';
import { analyze, mappedTitles } from './analyze';
import { existence, sitelinks } from './resolve';
import { readPage } from './pages';
import { NS, fullTitle, nsName, splitTitle, sourceLink, type SiteInfo } from './sites';
import { translateTexts, translateWikitext } from './translate';
import { interlanguageTemplates } from './wrappers';
import { WikiError } from './http';

export interface ImportDraft {
  sourceTitle: string;
  sourceRevid: number;
  qid: string | null;
  ns: number;
  nsName: string;
  title: string;
  existing: string | null;
  text: string;
  analysis: Omit<AnalyzeResult, 'text'>;
  summary: string;
}

export async function prepareImport(source: SiteInfo, target: SiteInfo, title: string, engine: MtEngine, translateTitle: boolean): Promise<ImportDraft> {
  const page = await readPage(source, title, true);
  if (!page) throw new WikiError('missingtitle', `${title} was not found on ${source.dbname}.`);
  const wrappers = await interlanguageTemplates(target);
  const result = await analyze(page.text, { source, target, wrappers }, { renameAllTemplates: true });
  let text = result.text;
  if (page.ns === NS.template && engine !== 'none') {
    text = await translateWikitext(text, { from: source.lang, to: target.lang, engine, keep: mappedTitles(result), categoryNs: nsName(target, NS.category) });
  }
  const { rest } = splitTitle(source, page.title);
  let existing: string | null = null;
  if (page.qid) existing = (await sitelinks([page.qid], target.dbname)).get(page.qid) || null;
  let localRest = rest;
  if (!existing) {
    const guess = fullTitle(target, page.ns, rest);
    if ((await existence(target, [guess])).get(guess)?.exists) existing = guess;
    else if (translateTitle && engine !== 'none') localRest = (await translateTexts([rest], source.lang, target.lang, engine))[0].replace(/[[\]{}|#<>]/g, '').trim() || rest;
  }
  const split = existing ? splitTitle(target, existing) : { ns: page.ns, rest: localRest };
  return {
    sourceTitle: page.title,
    sourceRevid: page.revid,
    qid: page.qid,
    ns: split.ns,
    nsName: nsName(target, split.ns),
    title: split.rest,
    existing,
    text,
    analysis: { changes: result.changes, missing: result.missing },
    summary: `${sourceLink(target, source, page.title)} (oldid ${page.revid})`,
  };
}
