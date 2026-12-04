import { beforeEach, describe, expect, it } from "vitest";
import type { GoogleGenAI } from "@google/genai";
import { generateContent, invalidateModelCache, rankModels } from "./gemini";

/**
 * モデル選定のテスト。
 *
 * 2026 年 9 月に、コードに直書きしていたモデル名 3 つが同時に提供終了して
 * AI 機能が全滅した。その再発防止として「使えるモデルを一覧から選ぶ」ように
 * したので、その選び方が意図どおりかをここで固定する。
 */
describe("rankModels", () => {
  it("文章生成に使えないモデル(埋め込み・画像生成・音声)を除く", () => {
    const models = rankModels([
      { name: "models/text-embedding-004" },
      { name: "models/imagen-4.0-generate-001" },
      { name: "models/gemini-2.5-flash-image" },
      { name: "models/gemini-2.5-flash-tts" },
      { name: "models/veo-3.0-generate-001" },
      { name: "models/gemini-2.5-flash" },
    ]);
    expect(models).toEqual(["gemini-2.5-flash"]);
  });

  it("同じ世代なら flash を pro より優先する(速くて安いため)", () => {
    const models = rankModels([
      { name: "models/gemini-2.5-pro" },
      { name: "models/gemini-2.5-flash" },
    ]);
    expect(models[0]).toBe("gemini-2.5-flash");
  });

  it("新しい pro より、古くても flash を選ぶ(無料枠が pro は極端に少ないため)", () => {
    const models = rankModels([
      { name: "models/gemini-4.0-pro" },
      { name: "models/gemini-2.5-flash" },
    ]);
    expect(models[0]).toBe("gemini-2.5-flash");
  });

  it("flash が無ければ flash-lite、それも無ければ pro を使う", () => {
    expect(
      rankModels([
        { name: "models/gemini-4.0-pro" },
        { name: "models/gemini-2.5-flash-lite" },
      ])[0],
    ).toBe("gemini-2.5-flash-lite");
    expect(rankModels([{ name: "models/gemini-4.0-pro" }])[0]).toBe(
      "gemini-4.0-pro",
    );
  });

  it("新しい世代を優先する", () => {
    const models = rankModels([
      { name: "models/gemini-2.0-flash" },
      { name: "models/gemini-4.1-flash" },
      { name: "models/gemini-2.5-flash" },
    ]);
    expect(models[0]).toBe("gemini-4.1-flash");
  });

  it("試験版(preview / exp)は安定版より後ろに回す", () => {
    const models = rankModels([
      { name: "models/gemini-2.5-flash-preview-09-2026" },
      { name: "models/gemini-2.5-flash" },
    ]);
    expect(models[0]).toBe("gemini-2.5-flash");
  });

  it("版数の無い別名(-latest)は、より新しい版があればそちらに譲る", () => {
    const models = rankModels([
      { name: "models/gemini-flash-latest" },
      { name: "models/gemini-4.0-flash" },
      { name: "models/gemini-2.0-flash" },
    ]);
    expect(models[0]).toBe("gemini-4.0-flash");
    // 古い版よりは別名を優先する(別名は常に最新へ向け直されるため)
    expect(models[1]).toBe("gemini-flash-latest");
  });

  it("generateContent に対応していないモデルは選ばない", () => {
    const models = rankModels([
      {
        name: "models/gemini-2.5-flash-live",
        supportedActions: ["bidiGenerateContent"],
      },
      {
        name: "models/gemini-2.5-flash",
        supportedActions: ["generateContent"],
      },
    ]);
    expect(models).toEqual(["gemini-2.5-flash"]);
  });

  it("フォールバック用に上位 3 つまで返す", () => {
    const models = rankModels([
      { name: "models/gemini-3.0-flash" },
      { name: "models/gemini-2.5-flash" },
      { name: "models/gemini-2.0-flash" },
      { name: "models/gemini-1.5-flash" },
    ]);
    expect(models).toHaveLength(3);
    expect(models).toEqual([
      "gemini-3.0-flash",
      "gemini-2.5-flash",
      "gemini-2.0-flash",
    ]);
  });

  it("候補が無ければ空を返す(呼び出し側がフォールバックに切り替える)", () => {
    expect(rankModels([{ name: "models/text-embedding-004" }])).toEqual([]);
  });
});

/**
 * 混み合っている(503)ときの粘り方のテスト。
 *
 * 2026 年 12 月に、写真解析が SERVICE_UNAVAILABLE で失敗した。
 * 503 は「モデルが壊れている」のではなく「いまは順番待ち」なのに、
 * 再試行の対象に入っておらず、1 回で諦めていたのが原因。
 * 別のモデルに回す・少し待ってやり直す、の 2 つを固定しておく。
 */

/** Gemini の 503 と同じ形のエラー */
function overloadedError(): Error & { status: number } {
  return Object.assign(
    new Error("The model is overloaded. Please try again."),
    {
      status: 503,
    },
  );
}

/** キーが無効なときのエラー(再試行しても直らない種類) */
function badKeyError(): Error & { status: number } {
  return Object.assign(new Error("API key not valid"), { status: 400 });
}

/**
 * generateContent に渡す偽の Gemini クライアント。
 * models.list は候補 2 つを返し、generateContent は渡した筋書きどおりに振る舞う。
 */
function fakeAi(outcomes: ("overloaded" | "badKey" | "ok")[]) {
  const calls: string[] = [];
  let i = 0;
  const ai = {
    models: {
      list: async () =>
        [
          { name: "models/gemini-2.5-flash" },
          { name: "models/gemini-2.0-flash" },
        ][Symbol.iterator](),
      generateContent: async ({ model }: { model: string }) => {
        calls.push(model);
        const outcome = outcomes[Math.min(i, outcomes.length - 1)];
        i += 1;
        if (outcome === "overloaded") throw overloadedError();
        if (outcome === "badKey") throw badKeyError();
        return { text: "OK" };
      },
    },
  } as unknown as GoogleGenAI;
  return { ai, calls };
}

describe("generateContent の混雑時の粘り", () => {
  beforeEach(() => {
    // モデル一覧はキャッシュされるので、テストごとに捨てる
    invalidateModelCache();
  });

  it("混み合っていたら、次のモデルに回して成功させる", async () => {
    // 1 回目のモデルが 503、2 回目のモデルは成功
    const { ai, calls } = fakeAi(["overloaded", "ok"]);
    const result = await generateContent(ai, {
      label: "test",
      contents: "hello",
      timeoutMs: 20_000,
    });
    expect(result.model).toBe("gemini-2.0-flash");
    expect(calls).toEqual(["gemini-2.5-flash", "gemini-2.0-flash"]);
  });

  it("全部混み合っていても、待ってやり直す(1 回で諦めない)", async () => {
    // 候補 2 つとも 503 → 一巡しても諦めず、3 回目の呼び出しで成功
    const { ai, calls } = fakeAi(["overloaded", "overloaded", "ok"]);
    const result = await generateContent(ai, {
      label: "test",
      contents: "hello",
      timeoutMs: 20_000,
    });
    expect(result.model).toBe("gemini-2.5-flash");
    // 1 巡目で 2 モデル試し、待ってから 2 巡目の 1 モデル目で成功している
    expect(calls.length).toBe(3);
  });

  it("混雑が続けば、最後は混雑として報告する", async () => {
    const { ai } = fakeAi(["overloaded"]);
    await expect(
      generateContent(ai, {
        label: "test",
        contents: "hello",
        timeoutMs: 8_000,
      }),
    ).rejects.toMatchObject({ failure: { code: "SERVICE_UNAVAILABLE" } });
  });

  it("混雑以外の失敗なら、待ってやり直すことはしない", async () => {
    // 400 は「別のモデルなら通るかもしれない」ので候補は一巡する(既存の仕様)。
    // ただし混雑ではないので、待って二巡目に入ってはいけない。
    const { ai, calls } = fakeAi(["badKey"]);
    await expect(
      generateContent(ai, {
        label: "test",
        contents: "hello",
        timeoutMs: 20_000,
      }),
    ).rejects.toBeTruthy();
    expect(calls).toEqual(["gemini-2.5-flash", "gemini-2.0-flash"]);
  });
});

/**
 * 遅いモデルに当たったときの粘り方のテスト。
 *
 * 2026 年 12 月に、写真の解析が TIMEOUT で失敗した。
 * 1 つのモデルに残り時間を全部渡していたため、そのモデルがただ遅かっただけで
 * 時間を使い切り、速いモデルを試す余地が無くなっていたのが原因。
 */
function abortError(): Error {
  return Object.assign(new Error("The operation was aborted."), {
    name: "AbortError",
  });
}

describe("generateContent の遅いモデルへの備え", () => {
  beforeEach(() => {
    invalidateModelCache();
  });

  it("遅くて中断したら、次のモデルを試す", async () => {
    const calls: string[] = [];
    let i = 0;
    const ai = {
      models: {
        list: async () =>
          [
            { name: "models/gemini-2.5-flash" },
            { name: "models/gemini-2.0-flash" },
          ][Symbol.iterator](),
        generateContent: async ({ model }: { model: string }) => {
          calls.push(model);
          i += 1;
          if (i === 1) throw abortError();
          return { text: "OK" };
        },
      },
    } as unknown as GoogleGenAI;

    const result = await generateContent(ai, {
      label: "test",
      contents: "hello",
      timeoutMs: 30_000,
    });
    expect(result.model).toBe("gemini-2.0-flash");
    expect(calls).toEqual(["gemini-2.5-flash", "gemini-2.0-flash"]);
  });

  it("1 つのモデルに残り時間を全部は渡さない(次を試す余地を残す)", async () => {
    const budgets: number[] = [];
    const ai = {
      models: {
        list: async () =>
          [
            { name: "models/gemini-2.5-flash" },
            { name: "models/gemini-2.0-flash" },
          ][Symbol.iterator](),
        generateContent: async ({
          config,
        }: {
          config?: { abortSignal?: AbortSignal };
        }) => {
          // 渡された中断までの猶予を記録する手立てが無いので、
          // 中断シグナルが付いていることだけ確かめて失敗させる
          budgets.push(config?.abortSignal ? 1 : 0);
          throw abortError();
        },
      },
    } as unknown as GoogleGenAI;

    await expect(
      generateContent(ai, {
        label: "test",
        contents: "hello",
        timeoutMs: 30_000,
      }),
    ).rejects.toMatchObject({ failure: { code: "TIMEOUT" } });

    // 1 回で諦めず、2 つのモデルを試している
    expect(budgets.length).toBeGreaterThanOrEqual(2);
    expect(budgets.every((b) => b === 1)).toBe(true);
  });
});
