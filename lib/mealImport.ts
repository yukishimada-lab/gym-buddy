/**
 * チャットで出した食事の内容を、アプリの下書きに取り込むためのリンク。
 *
 * 写真からの推定がうまくいかないときに、Claude とのチャットで
 * 「何を何グラム食べたか」を決めて、その結果をアプリに持ち込むためのもの。
 *
 * 作りは意図的に単純にしている。
 *
 * - リンクを開くと**下書きに入るだけ**で、保存はされない。
 *   中身を確かめて「記録する」を押して初めて記録になる
 * - 鍵もトークンも使わない。アプリにログインしている本人が、
 *   自分の画面で確認して保存するだけなので、増える権限が無い
 * - 数値は取り込むときに必ず検査して、桁外れな値や多すぎる品目は弾く
 *
 * URL が長くなりすぎないよう、キーは 1 文字にして base64url で畳む。
 */

import type { MealType } from "./types";

/** 1 回に取り込める品目の上限(URL の長さと、見直しやすさの両方から) */
export const MAX_IMPORT_ITEMS = 20;

/** 数値の上限(入力ミスや壊れたリンクで変な記録を作らせない) */
const MAX_GRAMS = 10_000;
const MAX_CALORIES = 20_000;
const MAX_MACRO = 2_000;

const MEAL_TYPES: MealType[] = ["breakfast", "lunch", "dinner", "snack"];

export type ImportItem = {
  name: string;
  /** グラム数。分からなければ null(外食など) */
  grams: number | null;
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
};

export type MealImport = {
  /** 朝食 / 昼食 / 夕食 / 間食。未指定なら画面の選択をそのまま使う */
  mealType: MealType | null;
  /** YYYY-MM-DD。未指定なら画面の日付をそのまま使う */
  date: string | null;
  items: ImportItem[];
};

/** URL に載せる短い形 */
type Packed = {
  m?: string;
  d?: string;
  i?: {
    n?: unknown;
    g?: unknown;
    k?: unknown;
    p?: unknown;
    f?: unknown;
    c?: unknown;
  }[];
};

function clamp(value: unknown, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(Math.round(n * 10) / 10, max);
}

function isDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromBase64Url(text: string): string {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** 取り込む内容をリンクに載せる形にする */
export function encodeMealImport(data: MealImport): string {
  const packed: Packed = {
    i: data.items.slice(0, MAX_IMPORT_ITEMS).map((item) => ({
      n: item.name,
      g: item.grams ?? undefined,
      k: item.calories,
      p: item.protein,
      f: item.fat,
      c: item.carbs,
    })),
  };
  if (data.mealType) packed.m = data.mealType;
  if (data.date) packed.d = data.date;
  return toBase64Url(JSON.stringify(packed));
}

/**
 * リンクに載っている内容を読み取る。
 * 壊れていたり、中身がおかしければ null を返す(画面は何も起きない)。
 */
export function decodeMealImport(value: string | null): MealImport | null {
  if (!value) return null;

  let packed: Packed;
  try {
    const parsed: unknown = JSON.parse(fromBase64Url(value));
    if (typeof parsed !== "object" || parsed === null) return null;
    packed = parsed as Packed;
  } catch {
    return null;
  }

  const rawItems = Array.isArray(packed.i) ? packed.i : [];
  const items: ImportItem[] = [];
  for (const raw of rawItems.slice(0, MAX_IMPORT_ITEMS)) {
    const name = typeof raw?.n === "string" ? raw.n.trim().slice(0, 60) : "";
    if (!name) continue;
    const grams = raw?.g == null ? null : clamp(raw.g, MAX_GRAMS);
    items.push({
      name,
      grams: grams === 0 ? null : grams,
      calories: clamp(raw?.k, MAX_CALORIES),
      protein: clamp(raw?.p, MAX_MACRO),
      fat: clamp(raw?.f, MAX_MACRO),
      carbs: clamp(raw?.c, MAX_MACRO),
    });
  }
  if (items.length === 0) return null;

  return {
    mealType: MEAL_TYPES.includes(packed.m as MealType)
      ? (packed.m as MealType)
      : null,
    date: isDate(packed.d) ? packed.d : null,
    items,
  };
}

/** 取り込んだ内容の合計(画面の案内に出す) */
export function importTotals(items: ImportItem[]) {
  return items.reduce(
    (total, item) => ({
      calories: total.calories + item.calories,
      protein: total.protein + item.protein,
      fat: total.fat + item.fat,
      carbs: total.carbs + item.carbs,
    }),
    { calories: 0, protein: 0, fat: 0, carbs: 0 },
  );
}
