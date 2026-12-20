const TTL = 3 * 60_000;
const MAX = 50_000;

export class TtlCache<V> {
  private map = new Map<string, { at: number; v: V }>();
  constructor(private ttl = TTL) {}
  get(key: string): V | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (Date.now() - hit.at > this.ttl) { this.map.delete(key); return undefined; }
    return hit.v;
  }
  set(key: string, v: V): void {
    if (this.map.size >= MAX) this.map.delete(this.map.keys().next().value as string);
    this.map.set(key, { at: Date.now(), v });
  }
  dropPrefix(prefix: string): void {
    for (const k of this.map.keys()) if (k.startsWith(prefix)) this.map.delete(k);
  }
  clear(): void { this.map.clear(); }
}

const listeners: ((dbname: string, title: string) => void)[] = [];
export function onPageChanged(fn: (dbname: string, title: string) => void): void { listeners.push(fn); }
export function pageChanged(dbname: string, title: string): void { for (const fn of listeners) fn(dbname, title); }

export async function pmap<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  });
  await Promise.all(workers);
  return out;
}
