export type SummaryKind = 'fix' | 'import' | 'update' | 'catsync' | 'catpopulate' | 'catcreate' | 'catedit' | 'catbulk';

const SUMMARIES: Record<string, Record<SummaryKind, string>> = {
  en: {
    fix: 'Fixed {n} links, categories and templates to local pages (Wikimedia ToolKIT)',
    import: 'Imported from {source} (Wikimedia ToolKIT)',
    update: 'Updated from {source} (Wikimedia ToolKIT)',
    catsync: 'Synchronised categories with {source}: +{added}, −{removed} (kitCat)',
    catpopulate: 'Added [[{category}]] as on {source} (kitCat)',
    catcreate: 'Created from {source} (kitCat)',
    catedit: 'Changed categories: {changes} (kitCat)',
    catbulk: 'Categories: {changes} (kitCat)',
  },
  bn: {
    fix: '{n}টি সংযোগ, বিষয়শ্রেণী ও টেমপ্লেট স্থানীয় পাতায় ঠিক করা হয়েছে (Wikimedia ToolKIT)',
    import: '{source} থেকে আমদানি (Wikimedia ToolKIT)',
    update: '{source} থেকে হালনাগাদ (Wikimedia ToolKIT)',
    catsync: '{source} অনুযায়ী বিষয়শ্রেণী সমন্বয়: +{added}, −{removed} (kitCat)',
    catpopulate: '{source} অনুযায়ী [[{category}]] যোগ (kitCat)',
    catcreate: '{source} থেকে তৈরি (kitCat)',
    catedit: 'বিষয়শ্রেণী পরিবর্তন: {changes} (kitCat)',
    catbulk: 'বিষয়শ্রেণী: {changes} (kitCat)',
  },
};

export function summary(lang: string, kind: SummaryKind, values: Record<string, string | number>): string {
  const set = SUMMARIES[lang] || SUMMARIES.en;
  return set[kind].replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}
