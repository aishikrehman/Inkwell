import type { FastifyInstance } from 'fastify';
import { searchTemplates, templateData, templateNamespaces } from '@wi/core';
import { bad, body, names, site } from '../http';

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export default async function wikieditTemplateRoutes(app: FastifyInstance) {
  app.get('/api/wikiedit/templates/search', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    const text = str(q.q, 255);
    return text ? searchTemplates(target, text) : [];
  });

  app.get('/api/wikiedit/templates/ns', async (req) => {
    const q = req.query as Record<string, unknown>;
    return templateNamespaces(await site(q.wiki));
  });

  app.post('/api/wikiedit/templates/data', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const list = names(b.titles, 20);
    if (!list.length) throw bad('Give at least one template.');
    return templateData(target, list);
  });
}
