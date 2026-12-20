import { config } from './config';

export class WikiError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

export type Params = Record<string, string | number | boolean | undefined>;

function form(params: Params): URLSearchParams {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries({ format: 'json', formatversion: 2, ...params } as Params)) {
    if (v === undefined || v === false) continue;
    out.set(k, v === true ? '1' : String(v));
  }
  return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function call(apiUrl: string, params: Params, opts: { post?: boolean; bearer?: string } = {}): Promise<any> {
  const body = form(params);
  const post = !!opts.post || body.toString().length > 1800;
  const headers: Record<string, string> = { 'User-Agent': config.userAgent, 'Api-User-Agent': config.userAgent };
  if (opts.bearer) headers.Authorization = `Bearer ${opts.bearer}`;
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = post
        ? await fetch(apiUrl, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(60_000) })
        : await fetch(`${apiUrl}?${body}`, { headers, signal: AbortSignal.timeout(30_000) });
    } catch (err) {
      if (attempt < 2) { await sleep(1000 * (attempt + 1)); continue; }
      throw new WikiError('http', `${new URL(apiUrl).host}: ${(err as Error).message}`);
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      await sleep(Number(res.headers.get('retry-after')) * 1000 || 2000 * (attempt + 1));
      continue;
    }
    const data = (await res.json().catch(() => null)) as any;
    if (!data) throw new WikiError('http', `${new URL(apiUrl).host}: HTTP ${res.status}`);
    if (data.error) {
      if (data.error.code === 'maxlag' && attempt < 4) { await sleep(5000); continue; }
      throw new WikiError(data.error.code, data.error.info || data.error.code);
    }
    return data;
  }
}

export function chunks<T>(list: T[], size = 50): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
