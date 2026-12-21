export type RibbonTab = 'home' | 'insert' | 'table' | 'media' | 'templates' | 'charts' | 'review' | 'view';
export type EditMode = 'source' | 'visual' | 'split';

export interface Choice { value: string; label: string }

export interface Cmd {
  id: string;
  label: string;
  icon: string;
  tab?: RibbonTab;
  group?: string;
  keys?: string;
  big?: boolean;
  disabled?: boolean;
  active?: boolean;
  hidden?: boolean;
  options?: Choice[];
  value?: string;
  pick?: (v: string) => void;
  run: () => void;
}

export const TABS: { id: RibbonTab; label: string; icon: string }[] = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'insert', label: 'Insert', icon: 'square-plus' },
  { id: 'table', label: 'Table', icon: 'table' },
  { id: 'media', label: 'Media', icon: 'photo' },
  { id: 'templates', label: 'Templates', icon: 'braces' },
  { id: 'charts', label: 'Charts', icon: 'chart-bar' },
  { id: 'review', label: 'Review', icon: 'checklist' },
  { id: 'view', label: 'View', icon: 'layout' },
];
