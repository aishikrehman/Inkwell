export type ToolCategory = 'links' | 'import' | 'categories' | 'lists' | 'maintenance' | 'wikidata' | 'editing' | 'files';
export type ToolProject = 'any' | 'wikipedia' | 'commons' | 'wikidata' | 'lexemes' | 'wikisource' | 'wiktionary' | 'wikiquote' | 'wikibooks' | 'wikivoyage' | 'wikinews' | 'wikiversity' | 'meta';
export type ToolStatus = 'stable' | 'beta' | 'new';
export type ChipStatus = 'notice' | 'warning' | 'success';
export type WmColor = 'red' | 'green' | 'blue';
export type BadgeColor = 'blue' | 'orange' | 'green';

export interface Tool {
  id: string;
  name: string;
  short: string;
  description: string;
  path: string;
  icon: string;
  category: ToolCategory;
  projects: ToolProject[];
  tags: string[];
  added: string;
  status: ToolStatus;
  needsLogin: boolean;
  features: string[];
}

export const CATEGORIES: { id: ToolCategory; label: string; color: WmColor }[] = [
  { id: 'links', label: 'Links', color: 'blue' },
  { id: 'import', label: 'Import', color: 'green' },
  { id: 'categories', label: 'Categories', color: 'red' },
  { id: 'lists', label: 'Page lists', color: 'blue' },
  { id: 'maintenance', label: 'Maintenance', color: 'red' },
  { id: 'wikidata', label: 'Wikidata', color: 'green' },
  { id: 'editing', label: 'Editing', color: 'blue' },
  { id: 'files', label: 'Files', color: 'red' },
];

export function colorOf(cat: ToolCategory): WmColor {
  return CATEGORIES.find((c) => c.id === cat)?.color ?? 'blue';
}

export const PROJECTS: { id: Exclude<ToolProject, 'any'>; label: string; icon: string }[] = [
  { id: 'wikipedia', label: 'Wikipedia', icon: 'brand-wikipedia' },
  { id: 'commons', label: 'Commons', icon: 'photo' },
  { id: 'wikidata', label: 'Wikidata', icon: 'database' },
  { id: 'lexemes', label: 'Lexemes', icon: 'abc' },
  { id: 'wikisource', label: 'Wikisource', icon: 'book' },
  { id: 'wiktionary', label: 'Wiktionary', icon: 'vocabulary' },
  { id: 'wikiquote', label: 'Wikiquote', icon: 'quote' },
  { id: 'wikibooks', label: 'Wikibooks', icon: 'books' },
  { id: 'wikivoyage', label: 'Wikivoyage', icon: 'plane' },
  { id: 'wikinews', label: 'Wikinews', icon: 'news' },
  { id: 'wikiversity', label: 'Wikiversity', icon: 'school' },
  { id: 'meta', label: 'Meta-Wiki', icon: 'world' },
];

export function forProject(tool: Tool, project: string): boolean {
  return tool.projects.includes('any') || tool.projects.includes(project as ToolProject);
}

export const STATUSES: { id: ToolStatus; label: string; chip: ChipStatus; color: BadgeColor }[] = [
  { id: 'stable', label: 'Stable', chip: 'notice', color: 'blue' },
  { id: 'beta', label: 'Beta', chip: 'warning', color: 'orange' },
  { id: 'new', label: 'New', chip: 'success', color: 'green' },
];

export const TOOLS: Tool[] = [
  {
    id: 'linkfixer',
    name: 'Link Fixer',
    short: 'Changes links to local pages',
    description: 'Changes links, categories and templates that point to the source wiki into their local pages on the target wiki.',
    path: '/tool/linkfixer',
    icon: 'link',
    category: 'links',
    projects: ['any'],
    tags: ['links', 'categories', 'templates', 'wikidata', 'interlanguage', 'red links'],
    added: '2026-12-21',
    status: 'stable',
    needsLogin: true,
    features: [
      'Finds local pages through Wikidata',
      'Fixes links, categories and templates',
      'Shows the difference before saving',
      'Runs in batches or in the background',
    ],
  },
  {
    id: 'importer',
    name: 'Importer',
    short: 'Copies pages from another wiki',
    description: 'Copies pages, templates and categories from the source wiki to the target wiki.',
    path: '/tool/importer',
    icon: 'download',
    category: 'import',
    projects: ['any'],
    tags: ['import', 'templates', 'translation', 'mint', 'google', 'sitelink', 'wikidata'],
    added: '2026-12-21',
    status: 'stable',
    needsLogin: true,
    features: [
      'Copies pages, templates and categories',
      'Machine translation of templates with MinT or Google',
      'Changes links to local pages',
      'Adds the Wikidata sitelink',
    ],
  },
  {
    id: 'kitcat',
    name: 'Category Management (kitCat)',
    short: 'Adds, removes and syncs categories',
    description: 'Adds, removes, moves and syncs categories on many pages at once.',
    path: '/tool/kitcat',
    icon: 'category',
    category: 'categories',
    projects: ['any'],
    tags: ['categories', 'kitcat', 'batch', 'sync', 'wikidata'],
    added: '2026-12-21',
    status: 'beta',
    needsLogin: true,
    features: [
      'Adds and removes categories in batches',
      'Syncs categories from the source wiki',
      'Keeps a log of every change',
    ],
  },
  {
    id: 'pagelists',
    name: 'Page lists generator',
    short: 'Builds page lists for the tools',
    description: "Builds a list of pages from a category, a user's contributions or a search, ready to use inside the tools.",
    path: '/tool/linkfixer',
    icon: 'list',
    category: 'lists',
    projects: ['any'],
    tags: ['lists', 'category', 'contributions', 'search', 'pages'],
    added: '2026-12-21',
    status: 'new',
    needsLogin: false,
    features: ['Pages of a category', "A user's contributions", 'Search results'],
  },
  {
    id: 'labels',
    name: 'Labels in many languages',
    short: 'Fills Wikidata labels in many languages',
    description: 'Shows labels, descriptions and aliases of Wikidata items in a table of languages, fills empty cells from Wikipedia titles or MinT translation, and saves after review.',
    path: '/tool/labels',
    icon: 'language',
    category: 'wikidata',
    projects: ['wikidata'],
    tags: ['wikidata', 'labels', 'descriptions', 'aliases', 'translation', 'MinT', 'multilingual'],
    added: '2026-12-21',
    status: 'new',
    needsLogin: true,
    features: ['Q-ids or items of a page list', 'Empty cells highlighted', 'Suggestions from Wikipedia titles', 'MinT translation', 'Save item or all, with pause and stop'],
  },
  {
    id: 'tagger',
    name: 'Maintenance tagging',
    short: 'Adds and removes maintenance tags',
    description: 'Adds or removes maintenance tags such as unreferenced, orphan or cleanup on one page or many, with the local template names found through Wikidata.',
    path: '/tool/tagger',
    icon: 'tags',
    category: 'maintenance',
    projects: ['wikipedia', 'wikivoyage', 'wikibooks', 'wikiversity', 'wikinews', 'wikiquote'],
    tags: ['tags', 'maintenance', 'cleanup', 'twinkle', 'multiple issues', 'templates', 'wikidata'],
    added: '2026-12-21',
    status: 'new',
    needsLogin: true,
    features: ['Finds the local tag templates through Wikidata', 'Tag sets per wiki: edit, export, import or load from a wiki page', 'Groups tags in the multiple issues template', 'Shows the tags a page has and the difference before saving', 'Batch runs with review, pause and stop'],
  },
  {
    id: 'reffill',
    name: 'Reference filler',
    short: 'Fills bare URL references',
    description: 'Turns references that are only a link into citation templates, using Citoid and the local citation templates with their own parameter names.',
    path: '/tool/reffill',
    icon: 'quote',
    category: 'maintenance',
    projects: ['wikipedia', 'wikivoyage', 'wikibooks', 'wikiversity', 'wikinews'],
    tags: ['references', 'citations', 'citoid', 'bare urls', 'cite web', 'reflinks', 'refill'],
    added: '2026-12-21',
    status: 'new',
    needsLogin: true,
    features: ['Finds bare URL references', 'Looks up citation data with Citoid', 'Uses the local cite templates and TemplateData parameter names', 'Before and after for every reference, editable', 'One reviewed edit'],
  },
  {
    id: 'wdmerge',
    name: 'Wikidata Merge',
    short: 'Merges duplicate Wikidata items',
    description: 'Compares two items side by side, warns about conflicting sitelinks and descriptions, then merges them and leaves a redirect. Works on lists of pairs too.',
    path: '/tool/wdmerge',
    icon: 'arrows-join',
    category: 'wikidata',
    projects: ['wikidata'],
    tags: ['wikidata', 'merge', 'duplicates', 'redirect', 'batch'],
    added: '2026-12-21',
    status: 'new',
    needsLogin: true,
    features: ['Side-by-side comparison', 'Conflict and cross-link warnings', 'Choose which item to keep', 'Automatic redirect', 'Lists of pairs with pause and stop'],
  },
  {
    id: 'sitelinks',
    name: 'Sitelink manager',
    short: 'Connects pages to Wikidata items',
    description: 'Shows which pages are connected to Wikidata, suggests items from old interlanguage links and search, connects, moves or creates items, removes interlanguage links and checks every sitelink of an item.',
    path: '/tool/sitelinks',
    icon: 'link',
    category: 'wikidata',
    projects: ['any'],
    tags: ['wikidata', 'sitelinks', 'interlanguage', 'interwiki', 'unconnected'],
    added: '2026-12-21',
    status: 'new',
    needsLogin: true,
    features: ['Suggestions from interlanguage links and search', 'Connect, move or create an item', 'Remove interlanguage links after review', 'Checks sitelinks for missing pages, redirects and disambiguation mismatches'],
  },
  {
    id: 'batchedit',
    name: 'Batch editor',
    short: 'Finds and replaces on many pages',
    description: 'Find and replace over a list of pages with plain or regex rules and rule packs, showing a diff before each save.',
    path: '/tool/batchedit',
    icon: 'replace',
    category: 'editing',
    projects: ['any'],
    tags: ['awb', 'jwb', 'regex', 'find and replace', 'typography', 'cleanup'],
    added: '2026-12-21',
    status: 'new',
    needsLogin: true,
    features: ['Plain and regex rules', 'Skips templates, comments, nowiki, pre and math', 'Built-in rule packs', 'Save, import, export or load rule packs from a wiki page', 'Diff review, auto-save, pause and stop'],
  },
  {
    id: 'disambig',
    name: 'Disambiguation fixer',
    short: 'Fixes links to disambiguation pages',
    description: 'Pick the right page for links to disambiguation pages, unlink them, or remove repeated links.',
    path: '/tool/disambig',
    icon: 'arrows-split',
    category: 'links',
    projects: ['any'],
    tags: ['disambiguation', 'dab', 'duplicate links', 'links'],
    added: '2026-12-21',
    status: 'new',
    needsLogin: true,
    features: ['Finds links to disambiguation pages, also through redirects', 'Choose from the disambiguation page\'s own links', 'Duplicate-link mode', 'Diff review, one edit per page'],
  },
  {
    id: 'filebatch',
    name: 'Batch file changes',
    short: 'Changes many file pages at once',
    description: 'Pick files in a thumbnail grid, then add or remove categories, replace text, add or swap a template or append text, reviewing every change before saving.',
    path: '/tool/filebatch',
    icon: 'photo-edit',
    category: 'files',
    projects: ['commons', 'wikipedia'],
    tags: ['files', 'commons', 'categories', 'templates', 'licence', 'regex', 'batch', 'VisualFileChange', 'ACDC'],
    added: '2026-12-21',
    status: 'new',
    needsLogin: true,
    features: ['Thumbnail grid with shift-click selection', 'Add or remove categories', 'Text and regex replace', 'Add or replace a template', 'Per-file diff, pause and stop'],
  },
  {
    id: 'wsindex',
    name: 'Wikisource Index wizard',
    short: 'Creates Index pages and checks transclusion',
    description: 'Reads a PDF or DjVu file, fills the Index form, builds the pagelist with a live preview, creates the Index page and lists Page: pages that are missing or not transcluded.',
    path: '/tool/wsindex',
    icon: 'book-2',
    category: 'maintenance',
    projects: ['wikisource'],
    tags: ['wikisource', 'proofread', 'index', 'pagelist', 'djvu', 'pdf', 'transclusion'],
    added: '2026-12-21',
    status: 'new',
    needsLogin: true,
    features: ['Page count and metadata from the file', 'Index fields from the wiki\'s own settings', 'Pagelist builder with live preview', 'Transclusion and proofreading gap check'],
  },
  {
    id: 'batchstatements',
    name: 'Batch statements',
    short: 'Runs QuickStatements-style commands on Wikidata',
    description: 'Takes QuickStatements V1 or CSV commands, checks them, shows every planned change per item and saves them with pause and stop.',
    path: '/tool/batchstatements',
    icon: 'list-check',
    category: 'wikidata',
    projects: ['wikidata', 'lexemes'],
    tags: ['wikidata', 'quickstatements', 'statements', 'batch', 'csv', 'claims'],
    added: '2026-12-21',
    status: 'new',
    needsLogin: true,
    features: ['QuickStatements V1 and CSV syntax', 'Checks values against property types', 'Skips statements that already exist', 'One edit per item, with pause and stop'],
  },
  {
    id: 'pagecreator',
    name: 'Bulk page creator',
    short: 'Creates many pages from a file',
    description: 'Creates pages from a text with page markers or from a table and a template, shows each page before saving and skips pages that exist.',
    path: '/tool/pagecreator',
    icon: 'file-plus',
    category: 'editing',
    projects: ['any'],
    tags: ['create', 'pagefromfile', 'csv', 'template', 'bulk'],
    added: '2026-12-21',
    status: 'new',
    needsLogin: true,
    features: ['Text with page markers', 'Table with a template', 'Preview of every page', 'Skip, append or overwrite existing pages'],
  },
  {
    id: 'welcome',
    name: 'Welcome new users',
    short: 'Welcomes new accounts',
    description: 'Lists new accounts with filters and posts your welcome message on their talk pages after review.',
    path: '/tool/welcome',
    icon: 'hand-love-you',
    category: 'maintenance',
    projects: ['any'],
    tags: ['welcome', 'new users', 'talk pages', 'community'],
    added: '2026-12-21',
    status: 'new',
    needsLogin: true,
    features: ['New accounts with edit-count filter', 'Your own message template', 'Skips existing talk pages', 'Pause and stop'],
  },
  {
    id: 'batchmove',
    name: 'Batch move',
    short: 'Moves many pages at once',
    description: 'Moves pages from a list of pairs or a rename rule, checks every pair first and moves them with pause and stop.',
    path: '/tool/batchmove',
    icon: 'arrows-right-left',
    category: 'editing',
    projects: ['any'],
    tags: ['move', 'rename', 'pages', 'batch'],
    added: '2026-12-21',
    status: 'new',
    needsLogin: true,
    features: ['List of pairs or a rename rule', 'Checks every pair before moving', 'Talk pages and subpages', 'Pause and stop'],
  },
  {
    id: 'redirects',
    name: 'Redirect fixer',
    short: 'Fixes double and broken redirects',
    description: 'Retargets double redirects to their final page, handles broken redirects and lists links that go through redirects.',
    path: '/tool/redirects',
    icon: 'corner-down-right',
    category: 'links',
    projects: ['any'],
    tags: ['redirects', 'double redirects', 'broken redirects', 'links'],
    added: '2026-12-21',
    status: 'new',
    needsLogin: true,
    features: ['Double redirects', 'Broken redirects', 'Links through redirects', 'Review before saving'],
  },
  {
    id: 'drafts',
    name: 'Move to draft',
    short: 'Moves articles to the Draft namespace',
    description: 'Moves an article to the Draft namespace, optionally tells its creator and adds a template to the draft.',
    path: '/tool/drafts',
    icon: 'file-arrow-right',
    category: 'maintenance',
    projects: ['wikipedia'],
    tags: ['draft', 'move', 'new pages', 'patrol'],
    added: '2026-12-21',
    status: 'new',
    needsLogin: true,
    features: ['Moves to Draft without a redirect', 'Message to the creator', 'Template on the draft', 'One page or a list'],
  },
  {
    id: 'wsocr',
    name: 'Wikisource OCR',
    short: 'Reads scanned pages with OCR',
    description: 'Runs OCR on the scans of an Index, shows the image beside editable text and creates the Page: pages as not proofread.',
    path: '/tool/wsocr',
    icon: 'scan',
    category: 'maintenance',
    projects: ['wikisource'],
    tags: ['wikisource', 'ocr', 'tesseract', 'proofread', 'scan'],
    added: '2026-12-21',
    status: 'new',
    needsLogin: true,
    features: ['Tesseract or Google OCR', 'Image beside editable text', 'Your own clean-up rules', 'Creates pages as not proofread'],
  },
  {
    id: 'fileusage',
    name: 'File usage replacer',
    short: 'Replaces a file on every wiki that uses it',
    description: 'Lists every page on every wiki that uses a file and replaces it with another file, with a diff for each page.',
    path: '/tool/fileusage',
    icon: 'photo-search',
    category: 'files',
    projects: ['commons', 'any'],
    tags: ['files', 'global usage', 'commons', 'replace'],
    added: '2026-12-21',
    status: 'new',
    needsLogin: true,
    features: ['Usage on every wiki', 'Handles namespace aliases and galleries', 'Diff for each page', 'Pause and stop'],
  },
];

export function toolById(id: string): Tool | undefined {
  return TOOLS.find((tool) => tool.id === id);
}

export function toolByPath(path: string): Tool | undefined {
  return TOOLS.find((tool) => tool.path === path && tool.category !== 'lists');
}

export function categoryLabel(id: ToolCategory): string {
  return CATEGORIES.find((c) => c.id === id)?.label ?? id;
}

export function statusInfo(id: ToolStatus): { label: string; chip: ChipStatus; color: BadgeColor } {
  return STATUSES.find((s) => s.id === id) ?? STATUSES[0];
}
