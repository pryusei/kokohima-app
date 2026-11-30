// scripts/gacha-import.mjs の型（docs/specs/T-84-gacha.md「データ」）
import type { GachaItem, GachaLabels } from "../packages/shared/src/schemas/gacha";

export declare const GACHA_TABLE_COLUMNS: string[];
export declare const ITEMS_JSON: string;
export declare function parseGachaTable(markdown: string, labels: GachaLabels): GachaItem[];
export declare function keepRetired<T extends { id: number; title?: string; retired?: true }>(
  previous: T[],
  next: T[],
  options?: { force?: boolean },
): (T & { retired?: true })[];
