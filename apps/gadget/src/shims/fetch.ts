const STRIP = /^(user-agent|api-user-agent)$/i;

function cleanHeaders(h: HeadersInit | undefined, sameOrigin: boolean): Record<string, string> {
  const out: Record<string, string> = {};
  if (!h) return out;
  const add = (k: string, v: string) => { if (!STRIP.test(k) || (sameOrigin && /^api-user-agent$/i.test(k))) out[k] = v; };
  if (h instanceof Headers) h.forEach((v, k) => add(k, v));
  else if (Array.isArray(h)) for (const [k, v] of h) add(k, v);
  else for (const k of Object.keys(h)) add(k, (h as Record<string, string>)[k]);
  return out;
}

const native = (url: string, init?: RequestInit) => window.fetch(url, init);

export function fetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
  const same = u.origin === location.origin;
  if (!same && /\/api\.php$/.test(u.pathname) && !u.searchParams.has('origin')) u.searchParams.set('origin', '*');
  return native(u.toString(), { ...init, headers: cleanHeaders(init.headers, same), credentials: same ? 'same-origin' : 'omit' });
}
