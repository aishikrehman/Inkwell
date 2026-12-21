import type { Page, Where } from './types';

export function currentPage(): Page {
  const c = (k: string) => mw.config.get(k);
  return {
    db: c('wgDBname'),
    title: String(c('wgPageName') || '').replace(/_/g, ' '),
    ns: Number(c('wgNamespaceNumber')),
    canonicalNs: String(c('wgCanonicalNamespace') || ''),
    id: Number(c('wgArticleId')) || 0,
    revid: Number(c('wgCurRevisionId') || c('wgRevisionId')) || 0,
    exists: Number(c('wgArticleId')) > 0,
    action: String(c('wgAction') || 'view'),
    isRedirect: !!c('wgIsRedirect'),
    model: String(c('wgPageContentModel') || 'wikitext'),
    contentLang: String(c('wgContentLanguage') || 'en'),
    userLang: String(c('wgUserLanguage') || 'en'),
    user: c('wgUserName') || null,
    skin: String(c('skin') || ''),
  };
}

export function isEditing(p: Page): boolean {
  return (p.action === 'edit' || p.action === 'submit') && p.model === 'wikitext';
}

function draftNs(): number | null {
  const ids = mw.config.get('wgNamespaceIds') || {};
  return typeof ids.draft === 'number' ? ids.draft : null;
}

export function matches(where: Where[], p: Page, editing: boolean): boolean {
  const view = p.action === 'view';
  const wikitext = p.model === 'wikitext';
  return where.some((w) => {
    switch (w) {
      case 'any': return p.ns >= 0;
      case 'edit': return editing;
      case 'missing': return !p.exists && p.ns >= 0 && (view || p.action === 'edit');
      case 'article': return view && p.exists && !p.isRedirect && wikitext && (p.ns === 0 || p.ns === draftNs());
      case 'category': return view && p.ns === 14;
      case 'file': return view && p.ns === 6;
      case 'usertalk': return view && p.ns === 3;
      case 'item': return p.db === 'wikidatawiki' && p.ns === 0 && p.model === 'wikibase-item';
      case 'wspage': return p.canonicalNs === 'Page' && p.ns >= 100;
      case 'wsindex': return p.canonicalNs === 'Index' && p.ns >= 100 && view;
      case 'redirect': return view && p.isRedirect;
      default: return false;
    }
  });
}
