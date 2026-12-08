/**
 * 連携トークンを使って食事を書き込む部分。
 *
 * 2 つの入口(REST の /api/meals/import と、コネクタの /api/mcp)が
 * 同じことをするので、ここにまとめてある。
 *
 * 実際の insert は Postgres の import_meals 関数が行う。
 * あれは security definer で、トークンを照合して meal_logs に
 * 追加することしかできない。読み取りも削除も他のテーブルもできない。
 *
 * Supabase の管理者キー(service_role)は使っていない。
 * あれは全テーブルを無制限に読み書き・削除できるので、食事だけに絞れない。
 */

import { createClient } from "@supabase/supabase-js";
import { normalizeImportRequest } from "./mealImport";
import type { MealType } from "./types";

export type MealWriteResult =
  | { ok: true; inserted: number; date: string; mealType: MealType }
  | {
      ok: false;
      /** invalid_token = 鍵が違う / invalid_input = 中身がおかしい / server = 設定漏れ */
      reason: "invalid_token" | "invalid_input" | "server";
      message: string;
    };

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

export async function writeMeal(
  token: string | null,
  body: unknown,
): Promise<MealWriteResult> {
  if (!token) {
    return {
      ok: false,
      reason: "invalid_token",
      message: "連携トークンがありません。",
    };
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    return {
      ok: false,
      reason: "server",
      message: "サーバー側の Supabase 設定がありません。",
    };
  }

  const checked = normalizeImportRequest(body);
  if (!checked.ok) {
    return { ok: false, reason: "invalid_input", message: checked.error };
  }
  const { mealType, items } = checked.value;
  const date = checked.value.date ?? todayInJapan();

  // 匿名キーで呼ぶ。import_meals は security definer なので、
  // 正しいトークンが渡されたときだけ、その持ち主の食事として insert される。
  const supabase = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await supabase.rpc("import_meals", {
    p_token: token,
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

  if (error) {
    if (error.message.includes("invalid token")) {
      return {
        ok: false,
        reason: "invalid_token",
        message:
          "連携トークンが正しくありません。アプリの「チャット連携の設定」で作り直してください。",
      };
    }
    return { ok: false, reason: "invalid_input", message: error.message };
  }

  return { ok: true, inserted: Number(data ?? 0), date, mealType };
}
