import { SITE_NAME, SITE_URL } from '@wi/shared';
export const config = {
  userAgent: `${SITE_NAME.replace(/\s+/g, '')}/0.1 (${(typeof process !== 'undefined' && process.env?.WI_CONTACT) || SITE_URL})`,
  wikidataApi: 'https://www.wikidata.org/w/api.php',
  matrixApi: 'https://meta.wikimedia.org/w/api.php',
};
