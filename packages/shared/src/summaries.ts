export type SummaryKind = 'fix' | 'import' | 'update' | 'catsync' | 'catpopulate' | 'catcreate' | 'catedit' | 'catbulk';

const SUMMARIES: Record<string, Record<SummaryKind, string>> = {
  en: {
    fix: 'Fixed {n} links, categories and templates to local pages · Wikimedia ToolKIT',
    import: 'Imported from {source} · Wikimedia ToolKIT',
    update: 'Updated from {source} · Wikimedia ToolKIT',
    catsync: 'Synchronised categories with {source}: +{added}, −{removed} · Wikimedia ToolKIT',
    catpopulate: 'Added [[{category}]] as on {source} · Wikimedia ToolKIT',
    catcreate: 'Created from {source} · Wikimedia ToolKIT',
    catedit: 'Changed categories: {changes} · Wikimedia ToolKIT',
    catbulk: 'Categories: {changes} · Wikimedia ToolKIT',
  },
  bn: {
    fix: '{n}টি সংযোগ, বিষয়শ্রেণী ও টেমপ্লেট স্থানীয় পাতায় ঠিক করা হয়েছে · Wikimedia ToolKIT',
    import: '{source} থেকে আমদানি · Wikimedia ToolKIT',
    update: '{source} থেকে হালনাগাদ · Wikimedia ToolKIT',
    catsync: '{source} অনুযায়ী বিষয়শ্রেণী সমন্বয়: +{added}, −{removed} · Wikimedia ToolKIT',
    catpopulate: '{source} অনুযায়ী [[{category}]] যোগ · Wikimedia ToolKIT',
    catcreate: '{source} থেকে তৈরি · Wikimedia ToolKIT',
    catedit: 'বিষয়শ্রেণী পরিবর্তন: {changes} · Wikimedia ToolKIT',
    catbulk: 'বিষয়শ্রেণী: {changes} · Wikimedia ToolKIT',
  },
};

export function summary(lang: string, kind: SummaryKind, values: Record<string, string | number>): string {
  const set = SUMMARIES[lang] || SUMMARIES.en;
  return set[kind].replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}
