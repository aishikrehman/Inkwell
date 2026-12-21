import { SITE_FILE, SITE_GLOBAL, SITE_ID, SITE_NAME, SITE_URL, SUMMARY_TAIL } from '../../../../packages/shared/src/site';
import type { GadgetApi, ToolDef, UserConfig } from './types';

export { SITE_FILE, SITE_ID, SITE_NAME, SITE_URL, SUMMARY_TAIL };

export const GLOBAL = SITE_GLOBAL;
export const key = (k: string): string => `${SITE_ID}-${k}`;

type Globals = Record<string, unknown>;
const w = (): Globals => window as unknown as Globals;

export const gadget = (): GadgetApi | undefined => w()[GLOBAL] as GadgetApi | undefined;
export const setGadget = (api: GadgetApi): void => { w()[GLOBAL] = api; };
export const userConfig = (): UserConfig => (w()[`${GLOBAL}Config`] as UserConfig) || {};
export const queue = (): [string, ToolDef][] => ((w()[`${GLOBAL}Queue`] ||= []) as [string, ToolDef][]);
