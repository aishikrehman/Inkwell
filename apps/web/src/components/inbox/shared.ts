import { diffLink, pageLink } from '@/components/me/shared';

export type NoteKind = 'mention' | 'talk' | 'thanks' | 'reverted' | 'linked' | 'other';
export interface Note {
  key: string; wiki: string; url: string; id: number; type: string; category: string; section: string; kind: NoteKind;
  at: string; title: string; agent: string; read: boolean; revid: number | null; header: string; body: string; link: string; bundled: number;
}
export interface WatchRow {
  key: string; wiki: string; url: string; type: 'edit' | 'new' | 'log'; ns: number; title: string; revid: number; oldRevid: number; user: string;
  at: string; comment: string; delta: number | null; unread: boolean; minor: boolean; bot: boolean; logType: string; logAction: string;
}
export interface InboxData {
  home: string; hours: number; notes: Note[]; unread: number; watch: WatchRow[]; watchWikis: string[];
  accounts: { wiki: string; url: string; editcount: number }[]; snoozes: Record<string, string>; errors: { wiki: string; message: string; code: string }[];
}

export type ItemKind = NoteKind | 'edit' | 'new' | 'log';
export interface Item {
  key: string; source: 'note' | 'watch'; kind: ItemKind; wiki: string; url: string; at: string; title: string; text: string; agent: string;
  read: boolean; link: string; noteId?: number; page?: string; delta?: number | null; bundled?: number;
}

export const KIND: Record<ItemKind, { icon: string; wm: 'blue' | 'green' | 'red'; label: string }> = {
  mention: { icon: 'at', wm: 'blue', label: 'Mention' },
  talk: { icon: 'message-circle', wm: 'blue', label: 'Talk page' },
  thanks: { icon: 'heart', wm: 'green', label: 'Thanks' },
  reverted: { icon: 'arrow-back-up', wm: 'red', label: 'Reverted' },
  linked: { icon: 'link', wm: 'green', label: 'Linked' },
  other: { icon: 'bell', wm: 'blue', label: 'Notice' },
  edit: { icon: 'pencil', wm: 'blue', label: 'Edit' },
  new: { icon: 'file-plus', wm: 'green', label: 'New page' },
  log: { icon: 'bolt', wm: 'red', label: 'Action' },
};

export function fromNote(n: Note): Item {
  const link = n.link || (n.title && n.url ? (n.revid ? diffLink(n.url, n.revid) : pageLink(n.url, n.title)) : '');
  return { key: n.key, source: 'note', kind: n.kind, wiki: n.wiki, url: n.url, at: n.at, title: n.header || n.type, text: n.body, agent: n.agent, read: n.read, link, noteId: n.id, bundled: n.bundled };
}

export function fromWatch(w: WatchRow): Item {
  const link = w.type === 'edit' && w.revid ? diffLink(w.url, w.revid, w.oldRevid || undefined) : pageLink(w.url, w.title);
  const text = w.type === 'log' ? [`${w.logType}/${w.logAction}`, w.comment].filter(Boolean).join(' · ') : w.comment;
  return { key: w.key, source: 'watch', kind: w.type, wiki: w.wiki, url: w.url, at: w.at, title: w.title, text, agent: w.user, read: !w.unread, link, page: w.title, delta: w.delta };
}

export type SnoozePreset = 'hour' | 'evening' | 'tomorrow' | 'nextweek';
export function snoozeUntil(p: SnoozePreset, from = new Date()): Date {
  const d = new Date(from);
  if (p === 'hour') return new Date(from.getTime() + 3_600_000);
  if (p === 'evening') {
    d.setHours(18, 0, 0, 0);
    if (d <= from) d.setDate(d.getDate() + 1);
    return d;
  }
  d.setHours(9, 0, 0, 0);
  if (p === 'tomorrow') { d.setDate(d.getDate() + 1); return d; }
  d.setDate(d.getDate() + (((8 - d.getDay()) % 7) || 7));
  return d;
}
