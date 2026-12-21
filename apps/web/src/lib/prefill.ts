import { useRoute } from 'vue-router';
import { target } from './wikis';

export interface Prefill { wiki: string; title: string; ids: string[]; qid: string }

function one(v: unknown): string {
  const x = Array.isArray(v) ? v[0] : v;
  return typeof x === 'string' ? x.trim() : '';
}

export function usePrefill(): Prefill {
  const q = useRoute().query;
  const wiki = one(q.wiki);
  if (wiki && /^[a-z0-9_]+$/.test(wiki) && wiki !== target.value) target.value = wiki;
  const ids = [...new Set([...one(q.ids).matchAll(/\b[QPL][1-9]\d{0,11}\b/gi)].map((m) => m[0].toUpperCase()))];
  const qid = /^Q[1-9]\d{0,11}$/i.test(one(q.qid)) ? one(q.qid).toUpperCase() : '';
  return { wiki, title: one(q.title).replace(/_/g, ' '), ids, qid };
}
