declare const __WI_SITE_NAME__: string | undefined;
declare const __WI_SITE_URL__: string | undefined;

const env: Record<string, string | undefined> = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const fromBuild = (v: string | undefined) => (v && v.trim()) || undefined;

export const SITE_NAME: string = fromBuild(typeof __WI_SITE_NAME__ !== 'undefined' ? __WI_SITE_NAME__ : undefined) ?? fromBuild(env.WI_SITE_NAME) ?? 'Inkwell';
export const SITE_ID: string = SITE_NAME.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'inkwell';
export const SITE_URL: string = fromBuild(typeof __WI_SITE_URL__ !== 'undefined' ? __WI_SITE_URL__ : undefined) ?? fromBuild(env.WI_PUBLIC_URL) ?? `https://${SITE_ID}.toolforge.org`;
export const SUMMARY_TAIL = ` · ${SITE_NAME}`;
export const SITE_FILE: string = SITE_NAME.replace(/[\s/\\?#%:]+/g, '_');
export const SITE_GLOBAL: string = ((n) => (/^[0-9]/.test(n) ? `_${n}` : n) || 'Inkwell')(SITE_NAME.replace(/[^A-Za-z0-9_$]/g, ''));
