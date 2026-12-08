/**
 * チャットから食事記録を「見る・直す・消す」ときの、入口の検査。
 *
 * 追加(lib/mealImport.ts)と違って、こちらは既にある記録に触れる。
 * 取り違えると別の記録が消えるので、id の形だけは必ず確かめる。
 *
 * 数値の上限は追加のときと同じものを使う。
 * DB 側(update_meal)でも同じ上限を持っているので、
 * ここを素通りしても壊れた値は入らない。
 */

import {
  clamp,
  isDate,
  MAX_CALORIES,
  MAX_GRAMS,
  MAX_MACRO,
  MEAL_TYPES,
} from "./mealImport";
import type { MealType } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

/** その日の記録を見るときの引数 */
export type ListArgs = { date: string | null };

/** 1 件直すときの引数。patch のキーは DB の列名に合わせてある */
export type PatchArgs = { id: string; patch: Record<string, unknown> };

function readObject(args: unknown): Record<string, unknown> | null {
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return null;
  }
  return args as Record<string, unknown>;
}

/** どの記録かを指す id。取り違え防止のため形を必ず確かめる */
function readId(input: Record<string, unknown>): string | null {
  const id = input.id;
  return typeof id === "string" && UUID.test(id.trim()) ? id.trim() : null;
}

export function normalizeListArgs(args: unknown): Checked<ListArgs> {
  // 引数なし(= 今日の分)も許す
  const input = args == null ? {} : readObject(args);
  if (!input) return { ok: false, error: "JSON のオブジェクトを送ってください。" };

  if (input.date == null || input.date === "") return { ok: true, value: { date: null } };
  if (!isDate(input.date)) {
    return { ok: false, error: "date は YYYY-MM-DD の形にしてください。" };
  }
  return { ok: true, value: { date: input.date } };
}

export function normalizeMealId(args: unknown): Checked<string> {
  const input = readObject(args);
  if (!input) return { ok: false, error: "JSON のオブジェクトを送ってください。" };

  const id = readId(input);
  if (!id) {
    return {
      ok: false,
      error:
        "id が必要です。先に list_meals でその日の記録を見て、消したいものの id を使ってください。",
    };
  }
  return { ok: true, value: id };
}

/** 数値の項目。キーは「Claude に見せる名前」→「DB の列名」 */
const NUMBERS: { from: string; to: string; max: number }[] = [
  { from: "calories", to: "calories", max: MAX_CALORIES },
  { from: "protein", to: "protein_g", max: MAX_MACRO },
  { from: "fat", to: "fat_g", max: MAX_MACRO },
  { from: "carbs", to: "carbs_g", max: MAX_MACRO },
];

export function normalizeMealPatch(args: unknown): Checked<PatchArgs> {
  const input = readObject(args);
  if (!input) return { ok: false, error: "JSON のオブジェクトを送ってください。" };

  const id = readId(input);
  if (!id) {
    return {
      ok: false,
      error:
        "id が必要です。先に list_meals でその日の記録を見て、直したいものの id を使ってください。",
    };
  }

  const patch: Record<string, unknown> = {};

  if (input.name !== undefined) {
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!name) {
      return { ok: false, error: "name を空にはできません。" };
    }
    patch.name = name.slice(0, 60);
  }

  if (input.mealType !== undefined) {
    if (!MEAL_TYPES.includes(input.mealType as MealType)) {
      return {
        ok: false,
        error: `mealType は ${MEAL_TYPES.join(" / ")} のどれかにしてください。`,
      };
    }
    patch.meal_type = input.mealType;
  }

  if (input.date !== undefined) {
    if (!isDate(input.date)) {
      return { ok: false, error: "date は YYYY-MM-DD の形にしてください。" };
    }
    patch.meal_date = input.date;
  }

  // 量は「分からない」(null)にも戻せる(外食など)
  if (input.grams !== undefined) {
    patch.amount_g =
      input.grams === null || input.grams === ""
        ? null
        : clamp(input.grams, MAX_GRAMS);
  }

  for (const field of NUMBERS) {
    if (input[field.from] !== undefined) {
      patch[field.to] = clamp(input[field.from], field.max);
    }
  }

  if (Object.keys(patch).length === 0) {
    return {
      ok: false,
      error:
        "直す項目がありません。name / grams / calories / protein / fat / carbs / mealType / date のどれかを渡してください。",
    };
  }

  return { ok: true, value: { id, patch } };
}
