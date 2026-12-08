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
export const MAX_GRAMS = 10_000;
export const MAX_CALORIES = 20_000;
export const MAX_MACRO = 2_000;

export const MEAL_TYPES: MealType[] = [
  "breakfast",
  "lunch",
  "dinner",
  "snack",
];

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

export function clamp(value: unknown, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(Math.round(n * 10) / 10, max);
}

export function isDate(value: unknown): value is string {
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

// ============================================================
// 以下は「リンクを開かずに、外から直接書き込む」ための入口の検査。
//
// POST /api/meals/import が受け取った JSON を、
// 保存してよい形まで絞り込む。リンク版(上)と同じ上限を使う。
//
// リンク版との違いは、こちらは**確認なしでそのまま保存される**こと。
// なので「おかしければ黙って直す」のではなく、
// はっきり断って理由を返す(呼ぶ側が気づけるように)。
// ============================================================

/** 外から書き込むときの、検査済みの中身 */
export type ImportRequest = {
  mealType: MealType;
  /** YYYY-MM-DD。省略されていたら null(サーバー側で今日の日付にする) */
  date: string | null;
  items: ImportItem[];
};

export type NormalizeResult =
  | { ok: true; value: ImportRequest }
  | { ok: false; error: string };

/** 数値の項目を読む。無ければ 0、桁外れなら上限で切る */
function readNumber(raw: unknown, max: number): number {
  if (raw == null || raw === "") return 0;
  return clamp(raw, max);
}

/**
 * 外から来た JSON を検査する。
 *
 * 通るのは「食事の種類」と「名前のある品目が 1 つ以上」がある場合だけ。
 * 日付は省略できる(サーバー側で今日になる)。
 */
export function normalizeImportRequest(body: unknown): NormalizeResult {
  if (typeof body !== "object" || body === null) {
    return { ok: false, error: "JSON のオブジェクトを送ってください。" };
  }
  const input = body as Record<string, unknown>;

  const mealType = input.mealType;
  if (!MEAL_TYPES.includes(mealType as MealType)) {
    return {
      ok: false,
      error: `mealType は ${MEAL_TYPES.join(" / ")} のどれかにしてください。`,
    };
  }

  let date: string | null = null;
  if (input.date != null && input.date !== "") {
    if (!isDate(input.date)) {
      return { ok: false, error: "date は YYYY-MM-DD の形にしてください。" };
    }
    date = input.date;
  }

  if (!Array.isArray(input.items)) {
    return { ok: false, error: "items は配列にしてください。" };
  }
  if (input.items.length > MAX_IMPORT_ITEMS) {
    return {
      ok: false,
      error: `items は 1 回につき ${MAX_IMPORT_ITEMS} 品目までです。`,
    };
  }

  const items: ImportItem[] = [];
  for (const raw of input.items) {
    if (typeof raw !== "object" || raw === null) {
      return { ok: false, error: "items の中身はオブジェクトにしてください。" };
    }
    const item = raw as Record<string, unknown>;
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (!name) {
      return { ok: false, error: "items には name(品目名)が必要です。" };
    }
    const grams = readNumber(item.grams, MAX_GRAMS);
    items.push({
      name: name.slice(0, 60),
      grams: grams === 0 ? null : grams,
      calories: readNumber(item.calories, MAX_CALORIES),
      protein: readNumber(item.protein, MAX_MACRO),
      fat: readNumber(item.fat, MAX_MACRO),
      carbs: readNumber(item.carbs, MAX_MACRO),
    });
  }

  if (items.length === 0) {
    return { ok: false, error: "items が空です。" };
  }

  return { ok: true, value: { mealType: mealType as MealType, date, items } };
}
