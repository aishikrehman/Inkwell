import type { Ctx } from '../shared';

export type { Ctx };
export interface Cursor { from: number; to: number; text: string }
export interface TextEdit { from: number; to: number; insert: string }
export interface Span { from: number; to: number }
