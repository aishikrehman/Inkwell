import type { WmColor } from './tools';

export interface ExternalTool { id: string; name: string; short: string; url: string; icon: string; color: WmColor }

export const EXTERNAL_TOOLS: ExternalTool[] = [
  { id: 'zury', name: 'Zury', short: 'Campaigns, events and contests', url: 'https://zury.toolforge.org', icon: 'trophy', color: 'red' },
  { id: 'xtools', name: 'XTools', short: 'Page and editor statistics', url: 'https://xtools.wmcloud.org', icon: 'chart-bar', color: 'blue' },
  { id: 'petscan', name: 'PetScan', short: 'Page lists from categories and more', url: 'https://petscan.wmcloud.org', icon: 'list-search', color: 'blue' },
  { id: 'pageviews', name: 'Pageviews', short: 'How often pages are read', url: 'https://pageviews.wmcloud.org', icon: 'eye', color: 'blue' },
  { id: 'copyvios', name: 'Copyvio Detector', short: 'Finds copied text', url: 'https://copyvios.toolforge.org', icon: 'copy', color: 'red' },
  { id: 'guc', name: 'Global contributions', short: "A user's edits on every wiki", url: 'https://guc.toolforge.org', icon: 'world-search', color: 'blue' },
  { id: 'wdqs', name: 'Wikidata Query Service', short: 'SPARQL queries on Wikidata', url: 'https://query.wikidata.org', icon: 'database-search', color: 'green' },
  { id: 'quickstatements', name: 'QuickStatements', short: 'Batch edits on Wikidata', url: 'https://quickstatements.toolforge.org', icon: 'list-check', color: 'green' },
  { id: 'reasonator', name: 'Reasonator', short: 'Readable view of Wikidata items', url: 'https://reasonator.toolforge.org', icon: 'id', color: 'green' },
  { id: 'mixnmatch', name: "Mix'n'match", short: 'Matches catalogues to Wikidata', url: 'https://mix-n-match.toolforge.org', icon: 'arrows-join', color: 'green' },
  { id: 'croptool', name: 'CropTool', short: 'Crops files on Commons', url: 'https://croptool.toolforge.org', icon: 'crop', color: 'red' },
  { id: 'citationhunt', name: 'Citation Hunt', short: 'Finds claims that need sources', url: 'https://citationhunt.toolforge.org', icon: 'quote', color: 'red' },
  { id: 'dashboard', name: 'Programs & Events Dashboard', short: 'Tracks edit-a-thons and courses', url: 'https://outreachdashboard.wmflabs.org', icon: 'school', color: 'red' },
];
