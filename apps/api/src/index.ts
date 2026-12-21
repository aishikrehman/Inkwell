import { SITE_NAME } from '@wi/shared';
import '@wi/db';
import { oauthVersion } from '@wi/core';
import { buildApp } from './app';

const port = Number(process.env.PORT) || 5100;
const host = process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1';

buildApp()
  .then(async (app) => {
    await app.listen({ port, host });
    void import('@wi/core').then((c) => c.wikis().catch(() => undefined));
    const v = oauthVersion();
    app.log.info(`${SITE_NAME} API on ${host}:${port}; login with OAuth ${v === 2 ? '2.0' : v === 1 ? '1.0a' : '(not set up)'}.`);
    const stop = async () => {
      await app.close();
      process.exit(0);
    };
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
  })
  .catch((err) => {
    console.error(`${SITE_NAME} API could not start:`, err);
    process.exit(1);
  });
