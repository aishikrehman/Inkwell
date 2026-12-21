export interface Cell { type: string; value: string; 'xml:lang'?: string; datatype?: string }
export type Row = Record<string, Cell>;
export interface Result { vars: string[]; rows: Row[] }

export const ENDPOINT = 'https://query.wikidata.org/sparql';
const ENTITY = /^https?:\/\/www\.wikidata\.org\/entity\/([QPL][1-9]\d*(?:-[FS][1-9]\d*)?)$/;
const FILE = /^https?:\/\/commons\.wikimedia\.org\/wiki\/Special:FilePath\/(.+)$/;
const ARTICLE = /^https?:\/\/([a-z0-9.-]+)\/wiki\/(.+)$/;
const NUM = /#(?:integer|decimal|double|float|int|long|short|nonNegativeInteger)$/;

export const PREFIXES: [string, string][] = [
  ['wd', 'http://www.wikidata.org/entity/'], ['wdt', 'http://www.wikidata.org/prop/direct/'], ['p', 'http://www.wikidata.org/prop/'],
  ['ps', 'http://www.wikidata.org/prop/statement/'], ['pq', 'http://www.wikidata.org/prop/qualifier/'], ['wikibase', 'http://wikiba.se/ontology#'],
  ['bd', 'http://www.bigdata.com/rdf#'], ['rdfs', 'http://www.w3.org/2000/01/rdf-schema#'], ['schema', 'http://schema.org/'],
  ['skos', 'http://www.w3.org/2004/02/skos/core#'], ['dct', 'http://purl.org/dc/terms/'], ['ontolex', 'http://www.w3.org/ns/lemon/ontolex#'],
  ['wdno', 'http://www.wikidata.org/prop/novalue/'], ['xsd', 'http://www.w3.org/2001/XMLSchema#'], ['geo', 'http://www.opengis.net/ont/geosparql#'],
];

export interface Example { id: string; label: string; query: string }

export function examples(lang: string, site: string): Example[] {
  const l = lang || 'en';
  const s = site.replace(/\/?$/, '/');
  return [
    { id: 'nolabel', label: 'Articles on this wiki whose item has no label in its language', query: `SELECT ?item ?article WHERE {\n  ?article schema:about ?item ; schema:isPartOf <${s}> .\n  FILTER NOT EXISTS { ?item rdfs:label ?l FILTER(LANG(?l) = "${l}") }\n}\nLIMIT 200` },
    { id: 'missing', label: 'Countries without an article on this wiki', query: `SELECT ?item ?itemLabel ?sitelinks WHERE {\n  ?item wdt:P31 wd:Q6256 ; wikibase:sitelinks ?sitelinks .\n  FILTER NOT EXISTS { ?a schema:about ?item ; schema:isPartOf <${s}> . }\n  SERVICE wikibase:label { bd:serviceParam wikibase:language "${l},en". }\n}\nORDER BY DESC(?sitelinks)` },
    { id: 'capitals', label: 'Capitals on a map', query: `SELECT ?city ?cityLabel ?coord WHERE {\n  ?country wdt:P31 wd:Q6256 ; wdt:P36 ?city .\n  ?city wdt:P625 ?coord .\n  SERVICE wikibase:label { bd:serviceParam wikibase:language "${l},en". }\n}` },
    { id: 'population', label: 'Most populous countries', query: `SELECT ?countryLabel ?population WHERE {\n  ?country wdt:P31 wd:Q6256 ; wdt:P1082 ?population .\n  SERVICE wikibase:label { bd:serviceParam wikibase:language "${l},en". }\n}\nORDER BY DESC(?population)\nLIMIT 20` },
    { id: 'lexemes', label: 'Lexemes of this language by lexical category', query: `SELECT ?categoryLabel (COUNT(?lexeme) AS ?count) WHERE {\n  ?language wdt:P218 "${l.split('-')[0]}" .\n  ?lexeme dct:language ?language ; wikibase:lexicalCategory ?category .\n  SERVICE wikibase:label { bd:serviceParam wikibase:language "${l},en". }\n}\nGROUP BY ?categoryLabel\nORDER BY DESC(?count)` },
    { id: 'images', label: 'Paintings with images', query: `SELECT ?item ?itemLabel ?image WHERE {\n  ?item wdt:P31 wd:Q3305213 ; wdt:P18 ?image ; wdt:P195 wd:Q19675 .\n  SERVICE wikibase:label { bd:serviceParam wikibase:language "${l},en". }\n}\nLIMIT 60` },
  ];
}

export const entityOf = (c?: Cell) => (c?.type === 'uri' ? c.value.match(ENTITY)?.[1] || null : null);
export function fileOf(c?: Cell): string | null {
  const m = c?.type === 'uri' ? c.value.match(FILE) : null;
  if (!m) return null;
  try { return decodeURIComponent(m[1]).replace(/_/g, ' '); } catch { return null; }
}
export function articleOf(c?: Cell): { host: string; title: string } | null {
  const m = c?.type === 'uri' ? c.value.match(ARTICLE) : null;
  if (!m || m[1] === 'www.wikidata.org' || m[1] === 'commons.wikimedia.org') return null;
  try { return { host: m[1], title: decodeURIComponent(m[2]).replace(/_/g, ' ') }; } catch { return null; }
}
export function pointOf(c?: Cell): { lat: number; lon: number } | null {
  if (!c || !/wktLiteral$/.test(c.datatype || '')) return null;
  const m = c.value.match(/^(?:<[^>]*>\s*)?Point\(\s*(-?[\d.]+)\s+(-?[\d.]+)\s*\)/i);
  if (!m) return null;
  const lon = Number(m[1]);
  const lat = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}
export const numberOf = (c?: Cell) => (c && NUM.test(c.datatype || '') && Number.isFinite(Number(c.value)) ? Number(c.value) : null);

const csvCell = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
export function toCsv(r: Result): string {
  return [r.vars.map(csvCell).join(','), ...r.rows.map((row) => r.vars.map((v) => csvCell(row[v]?.value ?? '')).join(','))].join('\r\n') + '\r\n';
}

export function usedPrefixes(q: string): string {
  const declared = new Set([...q.matchAll(/^\s*PREFIX\s+([\w-]*):/gim)].map((m) => m[1]));
  const lines = PREFIXES.filter(([p]) => !declared.has(p) && new RegExp(`(^|[\\s(/^|,;.])${p}:`, 'm').test(q.replace(/<[^>]*>/g, ''))).map(([p, iri]) => `PREFIX ${p}: <${iri}>`);
  return lines.join('\n');
}

export async function runQuery(query: string, signal: AbortSignal): Promise<Result> {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/sparql-results+json' },
    body: new URLSearchParams({ query }),
    signal,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(text.split('\n').find((l) => /Exception|error/i.test(l))?.slice(0, 400) || `HTTP ${res.status}`);
  const j = JSON.parse(text) as { head?: { vars?: string[] }; results?: { bindings?: Row[] } };
  return { vars: j.head?.vars || [], rows: j.results?.bindings || [] };
}
