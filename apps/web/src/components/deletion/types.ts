export type Role = 'tag' | 'discussion' | 'log' | 'notify' | 'userlog' | 'close' | 'untag';
export interface PlanEdit { title: string; role: Role; mode: 'replace' | 'create' | 'append' | 'section'; exists: boolean; revid: number | null; before: string; after: string; heading?: string }
export interface Plan { kind: 'speedy' | 'prod' | 'discussion'; title: string; ns: number; creator: string | null; venue: string | null; discussion: string | null; edits: PlanEdit[]; notes: string[] }
export interface SaveResult { title: string; discussion: string | null; done: { title: string; role: Role; revid: number | null; ok: boolean; error?: string }[] }

export interface Criterion { code: string; label: string; namespaces: number[] }
export interface Venue { id: string; label: string; namespaces: number[]; closeTop: string; category: string; log: string }
export interface Config {
  speedy: { criteria: Criterion[]; category: string; namespaces: number[] } | null;
  prod: { category: string; namespaces: number[] } | null;
  venues: Venue[];
}
export interface ConfigInfo { wiki: string; page: string; exists: boolean; config: Config; warnings: string[] }

export const ROLE: Record<Role, [string, string]> = {
  tag: ['tag', 'Tag the page'],
  discussion: ['messages', 'Start the discussion'],
  log: ['list', 'List it in the log'],
  notify: ['bell', 'Notify the creator'],
  userlog: ['notebook', 'Your log'],
  close: ['lock', 'Close the discussion'],
  untag: ['tag-off', 'Remove the tag'],
};

export const EXAMPLE = `{
  "deletion": {
    "speedy": {
      "tag": "{{db-multiple|{criteria}}}",
      "notify": "{{subst:db-notice|{page}}} ~~~~",
      "category": "Category:Candidates for speedy deletion",
      "tagNames": ["Db", "Db-multiple", "Db-g1"],
      "criteria": [
        { "code": "G1", "label": "Patent nonsense", "tag": "{{db-g1}}" }
      ]
    },
    "prod": {
      "tag": "{{subst:prod|{reason}}}",
      "notify": "{{subst:prod-notice|{page}}} ~~~~",
      "category": "Category:Proposed deletion",
      "tagNames": ["Proposed deletion/dated"],
      "namespaces": [0]
    },
    "venues": [{
      "id": "afd",
      "label": "Articles for deletion",
      "namespaces": [0],
      "tag": "{{subst:afd1|{subpage}}}",
      "discussion": "Wikipedia:Articles for deletion/{page}",
      "repeat": "Wikipedia:Articles for deletion/{page} ({n} nomination)",
      "text": "{{subst:afd2|pg={page}|text={reason}}} ~~~~",
      "log": "Wikipedia:Articles for deletion/Log/{logdate}",
      "notify": "{{subst:afd-notice|{page}|{discussion}}} ~~~~",
      "closeTop": "{{subst:afd top|'''{result}'''}} {rationale} ~~~~",
      "closeBottom": "{{subst:afd bottom}}",
      "tagNames": ["Article for deletion/dated"]
    }],
    "logDate": "{year} {monthName} {day}"
  }
}`;
