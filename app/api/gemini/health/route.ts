import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  GEMINI_NOT_CONFIGURED_MESSAGE,
  describeGeminiError,
  extractText,
  generateContent,
  getGeminiClient,
  resolveModels,
} from "@/lib/gemini";

export const maxDuration = 60;

const LABEL = "health";

/**
 * 画像の受け付けを試すための、ごく小さな画像(64x64 の単色 PNG)。
 *
 * 写真からの推定だけが毎回失敗するのに、文章の生成は通る、ということがあった。
 * 文章だけ試しても「AI は正常」と出てしまい、原因にたどり着けなかったので、
 * 画像を 1 枚送る試験も足している。小さいので無料枠はほとんど使わない。
 */
const PROBE_IMAGE_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAT0lEQVR42u3PQQkAAAgEsAt2/VMYxgi+hcEKLNO+FgEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQGBywI8cEE8aU9dHgAAAABJRU5ErkJggg==";

/**
 * GET /api/gemini/health
 *
 * AI 機能が動かないときに、原因(キー未設定 / キー無効 / モデル提供終了 /
 * レート制限)を切り分けるための自己診断エンドポイント。
 *
 * ブラウザ(スマホ)で開いたときは、そのまま読める日本語のページを返す。
 * 以前は JSON だけを返していたが、iPhone の Safari では
 *   - 文字コードの指定が無いため日本語が文字化けする
 *   - application/json はファイル扱いになり「ダウンロード」されてしまう
 * ので、肝心の原因が読めなかった。
 *
 * curl などから叩いたとき(Accept に text/html が無いとき)は、
 * これまでどおり JSON を返す。
 *
 * 画像を送らずに軽いテキスト生成を 1 回だけ試すので、失敗しても
 * 無料枠をほとんど消費しない。
 */

/** アプリのトップ(ログインの案内に使う) */
const APP_PATH = "/";

/** ブラウザで開かれたか(= 読めるページを返すべきか) */
function wantsHtml(request: Request): boolean {
  return (request.headers.get("accept") ?? "").includes("text/html");
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 画面に出す診断結果 */
type Diagnosis = {
  /** 見出しの前に出す記号(色だけに意味を持たせないため) */
  badge: "ok" | "ng" | "login";
  title: string;
  /** 何が起きているか(1〜2 文) */
  summary: string;
  /** 次に何をすればよいか */
  advice: string;
  /** 折りたたみの中に出す詳細(開発者向け) */
  details?: Record<string, unknown>;
};

const BADGE_STYLE = {
  ok: { mark: "✅", label: "正常", color: "#15803d", bg: "#f0fdf4" },
  ng: { mark: "⚠️", label: "問題あり", color: "#b91c1c", bg: "#fef2f2" },
  login: {
    mark: "🔒",
    label: "ログインが必要",
    color: "#92400e",
    bg: "#fffbeb",
  },
} as const;

function renderPage(diagnosis: Diagnosis): string {
  const badge = BADGE_STYLE[diagnosis.badge];
  const details = diagnosis.details
    ? `<details>
      <summary>詳しい情報(開発用)</summary>
      <pre>${escapeHtml(JSON.stringify(diagnosis.details, null, 2))}</pre>
    </details>`
    : "";

  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>AI 機能の自己診断 - gym-buddy</title>
<style>
  :root { color-scheme: light; }
  body {
    margin: 0; padding: 16px;
    background: #eef1f6; color: #1a1d21;
    font-family: -apple-system, BlinkMacSystemFont, "Hiragino Sans",
      "Hiragino Kaku Gothic ProN", "Noto Sans JP", Meiryo, sans-serif;
    -webkit-text-size-adjust: 100%;
    line-height: 1.7;
  }
  main { max-width: 32rem; margin: 0 auto; }
  h1 { font-size: 1rem; color: #52514e; margin: 0 0 12px; }
  .card {
    background: #fff; border-radius: 12px; padding: 16px;
    box-shadow: 0 1px 2px rgba(0,0,0,.06); margin-bottom: 12px;
  }
  .status {
    display: inline-flex; align-items: center; gap: 6px;
    border-radius: 999px; padding: 4px 12px;
    font-weight: 700; font-size: .875rem;
    color: ${badge.color}; background: ${badge.bg};
  }
  h2 { font-size: 1.125rem; margin: 12px 0 8px; }
  p { margin: 0 0 12px; }
  .advice { background: #f8fafc; border-radius: 8px; padding: 12px; margin: 0; }
  a.button {
    display: block; text-align: center; text-decoration: none;
    background: #2563eb; color: #fff; font-weight: 700;
    border-radius: 10px; padding: 12px; margin-top: 12px;
  }
  details { margin-top: 12px; }
  summary { cursor: pointer; font-size: .8125rem; color: #52514e; }
  pre {
    overflow-x: auto; background: #0f172a; color: #e2e8f0;
    padding: 12px; border-radius: 8px; font-size: .75rem; line-height: 1.5;
  }
  footer { font-size: .75rem; color: #52514e; text-align: center; }
</style>
</head>
<body>
<main>
  <h1>AI 機能の自己診断</h1>
  <div class="card">
    <span class="status">${badge.mark} ${badge.label}</span>
    <h2>${escapeHtml(diagnosis.title)}</h2>
    <p>${escapeHtml(diagnosis.summary)}</p>
    <p class="advice">${escapeHtml(diagnosis.advice)}</p>
    <a class="button" href="${APP_PATH}">アプリに戻る</a>
    ${details}
  </div>
  <footer>このページは、食事の写真解析・食品検索・外食検索が<br>使えるかどうかだけを確認します。</footer>
</main>
</body>
</html>`;
}

/**
 * ブラウザには読めるページを、それ以外には JSON を返す。
 * どちらも文字コードを明示する(指定が無いと Safari が誤判定して文字化けする)。
 */
function respond(
  request: Request,
  status: number,
  payload: Record<string, unknown>,
  diagnosis: Diagnosis,
): Response {
  if (wantsHtml(request)) {
    return new Response(renderPage(diagnosis), {
      status,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }
  return NextResponse.json(payload, {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return respond(
      request,
      401,
      { error: "ログインが必要です。" },
      {
        badge: "login",
        title: "ログインしてから開いてください",
        summary:
          "この診断は、gym-buddy にログインした状態でないと実行できません。",
        advice:
          "下の「アプリに戻る」からログインして、記録画面が出ることを確かめてから、もう一度このページを開いてください。ホーム画面のアプリでログインしていても、Safari では別扱いになります。いま見ているブラウザでログインし直す必要があります。",
      },
    );
  }

  const ai = getGeminiClient();
  if (!ai) {
    return respond(
      request,
      503,
      {
        ok: false,
        summary: GEMINI_NOT_CONFIGURED_MESSAGE,
        code: "NOT_CONFIGURED",
      },
      {
        badge: "ng",
        title: "API キーが設定されていません",
        summary: GEMINI_NOT_CONFIGURED_MESSAGE,
        advice:
          "Vercel の環境変数に GEMINI_API_KEY を設定して、デプロイし直してください。キーは https://aistudio.google.com/apikey で無料発行できます。",
        details: { code: "NOT_CONFIGURED" },
      },
    );
  }

  // このキーで使えるモデルの一覧(モデル名が古くないかの確認用)
  let availableModels: string[] | null = null;
  let listError: string | null = null;
  try {
    const pager = await ai.models.list();
    const names: string[] = [];
    for await (const model of pager) {
      const name = (model.name ?? "").replace(/^models\//, "");
      if (name) names.push(name);
      if (names.length >= 200) break;
    }
    availableModels = names.sort();
  } catch (e) {
    listError = describeGeminiError(e).code;
    console.error(`[gemini] ${LABEL} models.list failed: ${listError}`);
  }

  // 自動検出で「今回使うモデル」に選ばれたもの(先頭から順に試される)
  const selectedModels = await resolveModels(ai);

  // 実際に 1 回だけ生成してみる(ここが通れば本番の解析も通る)
  const startedAt = Date.now();
  try {
    const { response, model } = await generateContent(ai, {
      label: LABEL,
      timeoutMs: 20_000,
      contents: "「OK」とだけ返してください。",
    });
    const text = extractText(response, LABEL);
    const latencyMs = Date.now() - startedAt;

    // 文章が通ったら、次は画像を 1 枚送ってみる。
    // 写真からの推定だけが落ちるのか、AI 全体が駄目なのかを分けるため。
    const imageStartedAt = Date.now();
    let imageResult: Record<string, unknown>;
    try {
      const { response: imageResponse, model: imageModel } =
        await generateContent(ai, {
          label: `${LABEL}-image`,
          timeoutMs: 25_000,
          contents: [
            {
              role: "user",
              parts: [
                { text: "この画像は何色ですか。色の名前だけ答えてください。" },
                {
                  inlineData: {
                    mimeType: "image/png",
                    data: PROBE_IMAGE_BASE64,
                  },
                },
              ],
            },
          ],
        });
      imageResult = {
        ok: true,
        usedModel: imageModel,
        latencyMs: Date.now() - imageStartedAt,
        reply: extractText(imageResponse, `${LABEL}-image`).slice(0, 50),
      };
    } catch (imageError) {
      const imageFailure = describeGeminiError(imageError);
      console.error(`[gemini] ${LABEL}-image failed code=${imageFailure.code}`);
      imageResult = {
        ok: false,
        code: imageFailure.code,
        message: imageFailure.message,
        raw: imageFailure.raw,
        latencyMs: Date.now() - imageStartedAt,
      };
    }

    const imageOk = imageResult.ok === true;
    return respond(
      request,
      200,
      {
        ok: imageOk,
        summary: imageOk
          ? `AI は正常に応答しています(使用モデル: ${model})。`
          : "文章の生成は通りましたが、画像を送ると失敗します。",
        usedModel: model,
        latencyMs,
        reply: text.slice(0, 50),
        image: imageResult,
        selectedModels,
        availableModels,
        listError,
      },
      imageOk
        ? {
            badge: "ok",
            title: "AI 機能は正常に使えます",
            summary: `${model} が ${latencyMs} ミリ秒で応答しました。文章・画像のどちらも通ったので、写真解析・食品検索・外食検索はそのまま使えます。`,
            advice:
              "それでもアプリ側で失敗する場合は、その画面に出ているメッセージを控えて知らせてください。",
            details: {
              text: { usedModel: model, latencyMs, reply: text.slice(0, 50) },
              image: imageResult,
              selectedModels,
              availableModels,
              listError,
            },
          }
        : {
            badge: "ng",
            title: "写真の読み取りだけが失敗します",
            summary: `文章の生成は ${model} で通りましたが、画像を送ると「${imageResult.message}」で失敗しました。`,
            advice:
              "キーやモデルの問題ではなく、画像の受け付けだけが落ちています。下の「詳しい情報」をそのまま知らせてください(raw に Google からの生の返答が入っています)。",
            details: {
              text: { usedModel: model, latencyMs },
              image: imageResult,
              selectedModels,
              availableModels,
              listError,
            },
          },
    );
  } catch (e) {
    const failure = describeGeminiError(e);
    const latencyMs = Date.now() - startedAt;
    console.error(`[gemini] ${LABEL} generate failed code=${failure.code}`);
    return respond(
      request,
      failure.status,
      {
        ok: false,
        summary: failure.message,
        code: failure.code,
        latencyMs,
        selectedModels,
        availableModels,
        listError,
      },
      {
        badge: "ng",
        title: "AI 機能が使えません",
        summary: failure.message,
        advice:
          failure.code === "RATE_LIMITED"
            ? "無料枠の上限に当たっています。時間をおいてから試してください。何度も起きる場合は、使うモデルを GEMINI_MODEL で固定すると安定します。"
            : failure.code === "MODEL_UNAVAILABLE"
              ? "指定しているモデルが提供終了になっています。下の詳しい情報にある availableModels(使えるモデルの一覧)から選び直してください。"
              : "下の詳しい情報を控えて知らせてください。",
        details: {
          code: failure.code,
          raw: failure.raw,
          latencyMs,
          selectedModels,
          availableModels,
          listError,
        },
      },
    );
  }
}
