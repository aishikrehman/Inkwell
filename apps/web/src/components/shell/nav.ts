import { TOOLS as REGISTRY } from '@/lib/tools';

export interface NavPage {
  name: string;
  path: string;
  label: string;
  description: string;
  icon: string;
}

export const TOOLS: NavPage[] = REGISTRY.filter((x) => x.category !== 'lists').map((x) => ({
  name: x.id,
  path: x.path,
  label: x.id === 'kitcat' ? 'kitCat' : x.name,
  description: x.short,
  icon: x.icon,
}));

export const WIKI_PAGES: NavPage[] = [
  { name: 'main', path: '/', label: 'Main Page', description: 'Wikimedia ToolKIT', icon: 'home' },
  { name: 'tools', path: '/tools', label: 'All tools', description: 'Every tool, with filters', icon: 'apps' },
  { name: 'specialpages', path: '/wiki/Special:SpecialPages', label: 'Special pages', description: 'All tools and pages', icon: 'list-details' },
  { name: 'myedits', path: '/wiki/Special:MyEdits', label: 'My edits', description: 'Edits saved with these tools', icon: 'history' },
  { name: 'preferences', path: '/wiki/Special:Preferences', label: 'Preferences', description: 'Appearance and tool defaults', icon: 'settings' },
  { name: 'help', path: '/wiki/Help:Contents', label: 'Help', description: 'How the tools work', icon: 'help-circle' },
];

export const ALL_PAGES: NavPage[] = [...TOOLS, ...WIKI_PAGES];

export function pathOf(name: string): string {
  return ALL_PAGES.find((p) => p.name === name)?.path || '/';
}
