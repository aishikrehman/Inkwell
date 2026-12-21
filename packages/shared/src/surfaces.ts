export type Where = 'any' | 'edit' | 'missing' | 'article' | 'category' | 'file' | 'usertalk' | 'item' | 'wspage' | 'wsindex' | 'redirect';

export interface Surface {
  editor?: { transform?: true; panel?: string };
  wiki?: { where: Where[]; label: string };
}

export const TOOL_IDS = [
  'linkfixer', 'importer', 'kitcat', 'labels', 'tagger', 'reffill', 'wdmerge', 'sitelinks', 'filebatch', 'wsindex', 'batchedit', 'disambig',
  'batchstatements', 'batchmove', 'redirects', 'drafts', 'pagecreator', 'welcome', 'wsocr', 'fileusage', 'wikiedit', 'pagelists', 'recipes', 'health', 'worklists',
  'translate',
] as const;
export type ToolId = (typeof TOOL_IDS)[number];

const T = { transform: true } as const;

export const SURFACES: Record<ToolId, Surface> = {
  linkfixer: { editor: T, wiki: { where: ['article', 'edit'], label: 'Fix links' } },
  importer: { wiki: { where: ['missing'], label: 'Import this page' } },
  kitcat: { editor: T, wiki: { where: ['article', 'edit', 'category'], label: 'Categories' } },
  labels: { wiki: { where: ['item'], label: 'Labels in many languages' } },
  tagger: { editor: T, wiki: { where: ['article', 'edit'], label: 'Maintenance tags' } },
  reffill: { editor: T, wiki: { where: ['article', 'edit'], label: 'Fill references' } },
  wdmerge: { wiki: { where: ['item'], label: 'Merge items' } },
  sitelinks: { wiki: { where: ['item'], label: 'Sitelinks' } },
  filebatch: { wiki: { where: ['file'], label: 'File changes' } },
  wsindex: { wiki: { where: ['wsindex'], label: 'Index wizard' } },
  batchedit: { editor: T, wiki: { where: ['article', 'edit'], label: 'Find and replace' } },
  disambig: { editor: T, wiki: { where: ['article', 'edit'], label: 'Fix disambiguation links' } },
  batchstatements: { wiki: { where: ['item'], label: 'Batch statements' } },
  batchmove: { wiki: { where: ['article'], label: 'Move' } },
  redirects: { editor: T, wiki: { where: ['article', 'redirect'], label: 'Fix redirects' } },
  drafts: { wiki: { where: ['article'], label: 'Move to draft' } },
  pagecreator: {},
  welcome: { wiki: { where: ['usertalk'], label: 'Welcome' } },
  wsocr: { wiki: { where: ['wspage'], label: 'OCR' } },
  fileusage: { editor: T, wiki: { where: ['file', 'edit'], label: 'Replace file' } },
  wikiedit: { wiki: { where: ['any'], label: 'Open in WikiEdit' } },
  pagelists: {},
  recipes: { editor: T, wiki: { where: ['article', 'edit'], label: 'Recipes' } },
  health: { wiki: { where: ['article'], label: 'Page health' } },
  worklists: { wiki: { where: ['article'], label: 'Add to a worklist' } },
  translate: { editor: T },
};

export const TOOL_INFO: Record<ToolId, { name: string; short: string; path: string }> = {
  linkfixer: { name: 'Link Fixer', short: 'Changes links to local pages', path: '/tool/linkfixer' },
  importer: { name: 'Importer', short: 'Copies pages from another wiki', path: '/tool/importer' },
  kitcat: { name: 'Category Management (kitCat)', short: 'Adds, removes and syncs categories', path: '/tool/kitcat' },
  labels: { name: 'Labels in many languages', short: 'Fills Wikidata labels in many languages', path: '/tool/labels' },
  tagger: { name: 'Maintenance tagging', short: 'Adds and removes maintenance tags', path: '/tool/tagger' },
  reffill: { name: 'Reference filler', short: 'Fills bare URL references', path: '/tool/reffill' },
  wdmerge: { name: 'Wikidata Merge', short: 'Merges duplicate Wikidata items', path: '/tool/wdmerge' },
  sitelinks: { name: 'Sitelink manager', short: 'Connects pages to Wikidata items', path: '/tool/sitelinks' },
  filebatch: { name: 'Batch file changes', short: 'Changes many file pages at once', path: '/tool/filebatch' },
  wsindex: { name: 'Wikisource Index wizard', short: 'Creates Index pages and checks transclusion', path: '/tool/wsindex' },
  batchedit: { name: 'Batch editor', short: 'Finds and replaces on many pages', path: '/tool/batchedit' },
  disambig: { name: 'Disambiguation fixer', short: 'Fixes links to disambiguation pages', path: '/tool/disambig' },
  batchstatements: { name: 'Batch statements', short: 'Runs QuickStatements-style commands on Wikidata', path: '/tool/batchstatements' },
  batchmove: { name: 'Batch move', short: 'Moves many pages at once', path: '/tool/batchmove' },
  redirects: { name: 'Redirect fixer', short: 'Fixes double and broken redirects', path: '/tool/redirects' },
  drafts: { name: 'Move to draft', short: 'Moves articles to the Draft namespace', path: '/tool/drafts' },
  pagecreator: { name: 'Bulk page creator', short: 'Creates many pages from a file', path: '/tool/pagecreator' },
  welcome: { name: 'Welcome new users', short: 'Welcomes new accounts', path: '/tool/welcome' },
  wsocr: { name: 'Wikisource OCR', short: 'Reads scanned pages with OCR', path: '/tool/wsocr' },
  fileusage: { name: 'File usage replacer', short: 'Replaces a file on every wiki that uses it', path: '/tool/fileusage' },
  wikiedit: { name: 'WikiEdit', short: 'Edits a page with the other tools built in', path: '/tool/wikiedit' },
  pagelists: { name: 'Page lists generator', short: 'Builds page lists for the tools', path: '/tool/linkfixer' },
  recipes: { name: 'Recipes', short: 'Runs several tools on a page in one go', path: '/tool/recipes' },
  health: { name: 'Page health', short: 'Checks a page for common problems', path: '/tool/health' },
  worklists: { name: 'Worklists', short: 'Shared lists of pages to work through', path: '/tool/worklists' },
  translate: { name: 'Translate', short: 'Translates wikitext with MinT or Google', path: '/tool/importer' },
};

export const TRANSFORM_TOOLS: ToolId[] = TOOL_IDS.filter((id) => SURFACES[id].editor?.transform);

export function toolsFor(where: Where[]): ToolId[] {
  return TOOL_IDS.filter((id) => SURFACES[id].wiki?.where.some((w) => w === 'any' || where.includes(w)));
}
