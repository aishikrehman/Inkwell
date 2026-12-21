import fs from 'fs';
import path from 'path';
import type { FastifyInstance } from 'fastify';
import { ROOT } from '@wi/db';
import { limited } from './public';

const SPEC = path.join(ROOT, 'docs', 'openapi.yaml');

export default async function docsRoutes(app: FastifyInstance) {
  app.get('/api/v1/openapi.yaml', { config: limited(60) }, async (req, reply) => {
    const data = await fs.promises.readFile(SPEC);
    return reply
      .type('application/yaml; charset=utf-8')
      .header('Access-Control-Allow-Origin', '*')
      .header('Cache-Control', 'public, max-age=300')
      .header('X-Content-Type-Options', 'nosniff')
      .send(data);
  });
}
