import { NextResponse } from "next/server";
import { bearerToken, writeMeal } from "@/lib/mealWrite";
import { handleMcpPayload } from "@/lib/mcp";

/**
 * POST /api/mcp
 *
 * Claude の「コネクタ」から呼ばれる受け口。
 * ここを claude.ai の設定に登録すると、普通のトークルームで
 * 「卵 2 個食べた」と言うだけで食事記録に入る。
 *
 * 認証は Authorization: Bearer <連携トークン> だけ。
 * コネクタの設定画面で「リクエストヘッダ」として登録してもらう。
 *
 * できるのは食事の追加だけ(道具は record_meal 1 つしかない)。
 * 読み取りも削除もできないので、万が一トークンが漏れても
 * 起きるのは「食事記録が増えること」だけ。
 *
 * やりとりの決まりは lib/mcp.ts に、書き込みは lib/mealWrite.ts にある。
 */

/** Claude のクラウドから呼ばれるので、毎回その場で実行する */
export const dynamic = "force-dynamic";

/**
 * ブラウザの別サイトから勝手に呼ばれないようにする。
 *
 * この入口は cookie ではなくトークンで認証しているので元々乗っ取られないが、
 * MCP の決まりで Origin を確かめることになっているため確認する。
 * Claude のクラウドからの呼び出しには Origin が付かないので、
 * 「付いていて、かつ自分のサイト以外」のときだけ断る。
 */
function foreignOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).host !== new URL(request.url).host;
  } catch {
    return true;
  }
}

export async function POST(request: Request) {
  if (foreignOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  }

  const token = bearerToken(request);

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
      { status: 400 },
    );
  }

  const answer = await handleMcpPayload(payload, async (args) => {
    const written = await writeMeal(token, args);
    return written.ok
      ? {
          ok: true as const,
          inserted: written.inserted,
          date: written.date,
          mealType: written.mealType,
        }
      : { ok: false as const, message: written.message };
  });

  // 通知への返事は本文を返してはいけない決まりになっている
  if (answer.body === null) {
    return new Response(null, { status: answer.status });
  }
  return NextResponse.json(answer.body, { status: answer.status });
}

/** この入口は POST だけ。古い版の GET ストリームには対応しない */
export async function GET() {
  return NextResponse.json({ error: "Method Not Allowed" }, { status: 405 });
}

export async function DELETE() {
  return NextResponse.json({ error: "Method Not Allowed" }, { status: 405 });
}
