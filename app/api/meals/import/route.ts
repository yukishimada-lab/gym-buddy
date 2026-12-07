import { NextResponse } from "next/server";
import { bearerToken, writeMeal } from "@/lib/mealWrite";

/**
 * POST /api/meals/import
 *
 * 食事を外から直接記録するための入口(素の HTTP 版)。
 * Claude のコネクタからは /api/mcp のほうを使うが、
 * curl などから手で呼びたいときはこちらが分かりやすい。
 *
 * 認証は Authorization: Bearer <連携トークン> だけ。
 * ログインの cookie は使わない(アプリの外から呼ぶため)。
 *
 * このトークンでできるのは「食事を追加すること」だけ。
 * 詳しくは lib/mealWrite.ts を参照。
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
export async function POST(request: Request) {
  const token = bearerToken(request);
  if (!token) {
    return NextResponse.json(
      { error: "Authorization: Bearer <連携トークン> が必要です。" },
      { status: 401 },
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

  const written = await writeMeal(token, body);
  if (!written.ok) {
    const status =
      written.reason === "invalid_token"
        ? 401
        : written.reason === "server"
          ? 500
          : 400;
    return NextResponse.json({ error: written.message }, { status });
  }

  return NextResponse.json({
    inserted: written.inserted,
    date: written.date,
    mealType: written.mealType,
  });
}
