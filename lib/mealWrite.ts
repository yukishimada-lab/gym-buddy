/**
 * 連携トークンを使って食事記録を読み書きする部分。
 *
 * 2 つの入口(REST の /api/meals/import と、コネクタの /api/mcp)が
 * 同じことをするので、ここにまとめてある。
 *
 * 実際の読み書きは Postgres の 4 つの関数が行う。
 * どれも security definer で、トークンを照合したうえで
 * **その人の meal_logs の行だけ**を触る。
 *
 *   import_meals … 追加する
 *   list_meals   … その日の分を読む(1 日分より多くは返さない)
 *   update_meal  … 1 件直す
 *   delete_meal  … 1 件消す(まとめ消しの口は無い)
 *
 * 体重・トレーニング・マイ商品などには触れない。
 *
 * Supabase の管理者キー(service_role)は使っていない。
 * あれは全テーブルを無制限に読み書き・削除できるので、食事だけに絞れない。
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { normalizeImportRequest } from "./mealImport";
import type { MealType } from "./types";

/** 記録 1 件。id は「直す・消す」で使う */
export type MealRow = {
  id: string;
  meal_date: string;
  meal_type: MealType;
  food_name: string;
  amount_g: number | null;
  protein_g: number;
  fat_g: number;
  carbs_g: number;
  calories: number;
};

export type MealFailure = {
  ok: false;
  /** invalid_token = 鍵が違う / invalid_input = 中身がおかしい / server = 設定漏れ */
  reason: "invalid_token" | "invalid_input" | "not_found" | "server";
  message: string;
};

export type MealWriteResult =
  | { ok: true; inserted: number; date: string; mealType: MealType }
  | MealFailure;

export type MealListResult = { ok: true; meals: MealRow[] } | MealFailure;

/** 直した・消した記録の名前を返す(何に触ったか確かめられるように) */
export type MealNameResult = { ok: true; name: string } | MealFailure;

/** 日本時間の今日(サーバーの時刻は UTC なので 9 時間足して見る) */
export function todayInJapan(): string {
  return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** 文字列を連携トークンとして読む(空や空白だけなら null) */
export function readToken(value: string | null | undefined): string | null {
  const token = value?.trim();
  return token ? token : null;
}

/**
 * Authorization ヘッダから連携トークンを取り出す。
 *
 * 「Bearer 〜」が付いていても、鍵だけでも受け取る。
 * Claude のコネクタ設定は「API キー」を選ぶと Bearer を自動で付けるが、
 * 手で curl から呼ぶときは付け忘れることもある。
 * どちらでも通したほうが、設定でつまずく場所が 1 つ減る。
 */
export function bearerToken(request: Request): string | null {
  const header = (request.headers.get("authorization") ?? "").trim();
  if (!header) return null;

  const bearer = /^Bearer\s+(.+)$/i.exec(header);
  if (bearer) return readToken(bearer[1]);

  // 「Bearer」だけ(鍵が抜けている)や、Basic など別の方式は鍵として扱わない。
  // 鍵そのものには空白が入らないので、空白があれば方式名が付いていると分かる。
  if (/\s/.test(header) || /^bearer$/i.test(header)) return null;

  return readToken(header);
}

/**
 * 匿名キーで Supabase につなぐ。
 *
 * 匿名キーは誰でも見られる公開の値で、これ自体では何もできない。
 * 実際に通るかどうかは、関数に渡す連携トークン次第。
 */
function connect(): { ok: true; client: SupabaseClient } | MealFailure {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    return {
      ok: false,
      reason: "server",
      message: "サーバー側の Supabase 設定がありません。",
    };
  }
  return {
    ok: true,
    client: createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    }),
  };
}

/** 鍵とつなぎ先をまとめて用意する。足りなければ理由を返す */
function ready(
  token: string | null,
): { ok: true; client: SupabaseClient; token: string } | MealFailure {
  if (!token) {
    return {
      ok: false,
      reason: "invalid_token",
      message: "連携トークンがありません。",
    };
  }
  const connected = connect();
  if (!connected.ok) return connected;
  return { ok: true, client: connected.client, token };
}

/** DB から返ってきたエラーを、読んで分かる形に言い換える */
function explain(message: string): MealFailure {
  if (message.includes("invalid token")) {
    return {
      ok: false,
      reason: "invalid_token",
      message:
        "連携トークンが正しくありません。アプリの「チャット連携の設定」で作り直してください。",
    };
  }
  if (message.includes("meal not found")) {
    return {
      ok: false,
      reason: "not_found",
      message:
        "その記録が見つかりませんでした。消された後か、id が違うのかもしれません。list_meals でもう一度確かめてください。",
    };
  }
  return { ok: false, reason: "invalid_input", message };
}

/** 食事を追加する */
export async function writeMeal(
  token: string | null,
  body: unknown,
): Promise<MealWriteResult> {
  const prepared = ready(token);
  if (!prepared.ok) return prepared;

  const checked = normalizeImportRequest(body);
  if (!checked.ok) {
    return { ok: false, reason: "invalid_input", message: checked.error };
  }
  const { mealType, items } = checked.value;
  const date = checked.value.date ?? todayInJapan();

  const { data, error } = await prepared.client.rpc("import_meals", {
    p_token: prepared.token,
    p_meal_date: date,
    p_meal_type: mealType,
    p_items: items.map((item) => ({
      name: item.name,
      amount_g: item.grams,
      calories: item.calories,
      protein_g: item.protein,
      fat_g: item.fat,
      carbs_g: item.carbs,
    })),
  });

  if (error) return explain(error.message);
  return { ok: true, inserted: Number(data ?? 0), date, mealType };
}

/** その日の食事記録を読む(1 日分より多くは返ってこない) */
export async function listMeals(
  token: string | null,
  date: string | null,
): Promise<MealListResult> {
  const prepared = ready(token);
  if (!prepared.ok) return prepared;

  const { data, error } = await prepared.client.rpc("list_meals", {
    p_token: prepared.token,
    p_meal_date: date,
  });

  if (error) return explain(error.message);
  return { ok: true, meals: (data ?? []) as MealRow[] };
}

/** 食事記録を 1 件直す。patch のキーは DB の列名 */
export async function updateMeal(
  token: string | null,
  id: string,
  patch: Record<string, unknown>,
): Promise<MealNameResult> {
  const prepared = ready(token);
  if (!prepared.ok) return prepared;

  const { data, error } = await prepared.client.rpc("update_meal", {
    p_token: prepared.token,
    p_id: id,
    p_patch: patch,
  });

  if (error) return explain(error.message);
  return { ok: true, name: String(data ?? "") };
}

/** 食事記録を 1 件消す。まとめ消しの口は無い */
export async function deleteMeal(
  token: string | null,
  id: string,
): Promise<MealNameResult> {
  const prepared = ready(token);
  if (!prepared.ok) return prepared;

  const { data, error } = await prepared.client.rpc("delete_meal", {
    p_token: prepared.token,
    p_id: id,
  });

  if (error) return explain(error.message);
  return { ok: true, name: String(data ?? "") };
}
