import { SITE_NAME } from './site';
export type SummaryKind = 'fix' | 'import' | 'update' | 'catsync' | 'catpopulate' | 'catcreate' | 'catedit' | 'catbulk' | 'translate';

const SUMMARIES: Record<string, Record<SummaryKind, string>> = {
  en: {
    fix: `Fixed {n} links, categories and templates to local pages · ${SITE_NAME}`,
    import: `Imported from {source} · ${SITE_NAME}`,
    update: `Updated from {source} · ${SITE_NAME}`,
    catsync: `Synchronised categories with {source}: +{added}, −{removed} · ${SITE_NAME}`,
    catpopulate: `Added [[{category}]] as on {source} · ${SITE_NAME}`,
    catcreate: `Created from {source} · ${SITE_NAME}`,
    catedit: `Changed categories: {changes} · ${SITE_NAME}`,
    catbulk: `Categories: {changes} · ${SITE_NAME}`,
    translate: `Translated from {source} · ${SITE_NAME}`,
  },
  bn: {
    fix: `{n}টি সংযোগ, বিষয়শ্রেণী ও টেমপ্লেট স্থানীয় পাতায় ঠিক করা হয়েছে · ${SITE_NAME}`,
    import: `{source} থেকে আমদানি · ${SITE_NAME}`,
    update: `{source} থেকে হালনাগাদ · ${SITE_NAME}`,
    catsync: `{source} অনুযায়ী বিষয়শ্রেণী সমন্বয়: +{added}, −{removed} · ${SITE_NAME}`,
    catpopulate: `{source} অনুযায়ী [[{category}]] যোগ · ${SITE_NAME}`,
    catcreate: `{source} থেকে তৈরি · ${SITE_NAME}`,
    catedit: `বিষয়শ্রেণী পরিবর্তন: {changes} · ${SITE_NAME}`,
    catbulk: `বিষয়শ্রেণী: {changes} · ${SITE_NAME}`,
    translate: `{source} থেকে অনূদিত · ${SITE_NAME}`,
  },
};

export function summary(lang: string, kind: SummaryKind, values: Record<string, string | number>): string {
  const set = SUMMARIES[lang] || SUMMARIES.en;
  return set[kind].replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}
