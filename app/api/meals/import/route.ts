import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { normalizeImportRequest } from "@/lib/mealImport";

/**
 * POST /api/meals/import
 *
 * 食事を外から直接記録するための入口。
 * チャットで「何を何グラム食べた」と伝えれば、そのまま記録に入る
 * (リンクを開いたり、アプリ側で「記録する」を押したりしなくてよい)。
 *
 * 認証は Authorization: Bearer <連携トークン> だけ。
 * ログインの cookie は使わない(アプリの外から呼ぶため)。
 *
 * ■ このトークンでできることは「食事を追加する」だけ
 *
 *   実際の書き込みは Postgres の import_meals 関数に任せている。
 *   あの関数はトークンを照合して meal_logs に insert するだけで、
 *   読み取りも削除も、他のテーブルへのアクセスもできない。
 *   つまり万が一トークンが漏れても、できるのは
 *   「食事記録が増えること」だけ。アプリの「連携」画面で消せば即座に無効になる。
 *
 *   Supabase の管理者キー(service_role)は**使っていない**。
 *   あれは全テーブルを無制限に読み書きできるので、
 *   食事だけに絞ることができない。
 *
 * ■ リクエスト
 *   Authorization: Bearer gb_xxxxxxxx
 *   { "mealType": "lunch",
 *     "date": "2026-12-07",            // 省略すると今日(日本時間)
 *     "items": [
 *       { "name": "白米", "grams": 200,
 *         "calories": 312, "protein": 5, "fat": 0.6, "carbs": 74.2 }
 *     ] }
 *
 * ■ 応答
 *   { "inserted": 1, "date": "2026-12-07", "mealType": "lunch" }
 */

/** 日本時間の今日(サーバーの時刻は UTC なので 9 時間足して見る) */
function todayInJapan(): string {
  const now = new Date(Date.now() + 9 * 60 * 60 * 1000);
  return now.toISOString().slice(0, 10);
}

/** Authorization ヘッダから連携トークンを取り出す */
function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const token = match?.[1]?.trim();
  return token ? token : null;
}

export async function POST(request: Request) {
  const token = bearerToken(request);
  if (!token) {
    return NextResponse.json(
      { error: "Authorization: Bearer <連携トークン> が必要です。" },
      { status: 401 },
    );
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    return NextResponse.json(
      { error: "サーバー側の Supabase 設定がありません。" },
      { status: 500 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "JSON として読めませんでした。" },
      { status: 400 },
    );
  }

  const checked = normalizeImportRequest(body);
  if (!checked.ok) {
    return NextResponse.json({ error: checked.error }, { status: 400 });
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
    // トークンが違う場合だけは 401 で返す(呼ぶ側が原因を切り分けられるように)
    const invalid = error.message.includes("invalid token");
    return NextResponse.json(
      {
        error: invalid
          ? "連携トークンが正しくありません。アプリの「連携」画面で作り直してください。"
          : `記録できませんでした: ${error.message}`,
      },
      { status: invalid ? 401 : 400 },
    );
  }

  return NextResponse.json({ inserted: Number(data ?? 0), date, mealType });
}
