import type { FastifyInstance } from 'fastify';
import { itemsToTitles } from '@wi/core';
import { bad, body, site } from '../http';

export default async function sparqlRoutes(app: FastifyInstance) {
  app.post('/api/sparql/titles', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    if (!Array.isArray(b.ids)) throw bad('Give a list of item ids.');
    const ids = [...new Set(b.ids.filter((x): x is string => typeof x === 'string' && /^Q[1-9]\d{0,11}$/.test(x)))];
    if (!ids.length) throw bad('The results have no Wikidata items.', 'noitems');
    if (ids.length > 5000) throw bad('Give at most 5000 items.');
    return itemsToTitles(target, ids);
  });
}
