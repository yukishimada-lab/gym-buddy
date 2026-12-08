import { describe, expect, it, vi } from "vitest";
import {
  DELETE_MEAL,
  handleMcpMessage,
  handleMcpPayload,
  LIST_MEALS,
  RECORD_MEAL,
  SUPPORTED_PROTOCOL_VERSIONS,
  TOOLS,
  UPDATE_MEAL,
  type MealTools,
} from "./mcp";

/**
 * コネクタ(MCP)のやりとりのテスト。
 *
 * 相手は Claude のクラウドなので、こちらから試しづらい。
 * 「決まりどおりの形で答えているか」をここで固定しておく。
 *
 * とくに大事なのは次の 3 つ。
 *  - 生えている道具が食事記録まわりの 4 つだけであること
 *    (増えると、できることが増えてしまう)
 *  - 消す・直すときに、id の形をちゃんと確かめていること
 *    (取り違えると別の記録が消える)
 *  - 失敗したとき、通信の失敗ではなく「道具の失敗」として
 *    理由を返すこと(Claude が読んで直せる)
 */

const SAMPLE_ID = "3f1c2b4a-5d6e-4f70-8a91-b2c3d4e5f607";

const tools = (over: Partial<MealTools> = {}): MealTools => ({
  record: async () => ({ ok: true, inserted: 2, date: "2026-12-08", mealType: "lunch" }),
  list: async () => ({ ok: true, meals: [] }),
  update: async () => ({ ok: true, name: "白米" }),
  remove: async () => ({ ok: true, name: "白米" }),
  ...over,
});

/** どの道具も呼ばれてはいけないときに使う */
const none = (): MealTools => {
  const boom = () => {
    throw new Error("呼ばれてはいけない");
  };
  return { record: boom, list: boom, update: boom, remove: boom };
};

const call = (name: string, args: unknown, deps: MealTools = tools()) =>
  handleMcpMessage(
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } },
    deps,
  );

const textOf = (answer: { body: unknown }) =>
  (answer.body as { result: { content: { text: string }[] } }).result.content[0].text;

const isError = (answer: { body: unknown }) =>
  (answer.body as { result: { isError: boolean } }).result.isError;

const validMeal = {
  mealType: "lunch",
  items: [
    { name: "白米", grams: 200, calories: 312, protein: 5, fat: 0.6, carbs: 74.2 },
    { name: "卵", grams: 50, calories: 76, protein: 6.2, fat: 5.2, carbs: 0.2 },
  ],
};

describe("生えている道具", () => {
  it("食事記録まわりの 4 つだけ(増えていない)", () => {
    expect(TOOLS.map((t) => t.name)).toEqual([
      RECORD_MEAL,
      LIST_MEALS,
      UPDATE_MEAL,
      DELETE_MEAL,
    ]);
  });

  it("まとめ消しの道具は無い", () => {
    const names = TOOLS.map((t) => t.name).join(" ");
    expect(names).not.toMatch(/delete_meals|delete_all|clear/);
  });

  it("知らない道具は断る", async () => {
    const answer = await call("delete_everything", {}, none());
    expect(answer.body).toMatchObject({
      error: { code: -32602, message: expect.stringContaining("delete_everything") },
    });
  });

  it("持っていない機能は「無い」と答える(空の一覧を返さない)", async () => {
    for (const method of ["resources/list", "prompts/list", "sampling/createMessage"]) {
      const answer = await handleMcpMessage({ jsonrpc: "2.0", id: 1, method }, none());
      expect(answer.status).toBe(404);
      expect(answer.body).toMatchObject({ error: { code: -32601 } });
    }
  });
});

describe("つなぎ始めのやりとり", () => {
  it("initialize に、相手が名乗った版で答える", async () => {
    const answer = await handleMcpMessage(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {} },
      },
      none(),
    );
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "gym-buddy" },
      },
    });
  });

  it("知らない版なら、こちらの一番新しい版で答える", async () => {
    const answer = await handleMcpMessage(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "1.0.0" } },
      none(),
    );
    const result = (answer.body as { result: { protocolVersion: string } }).result;
    expect(result.protocolVersion).toBe(SUPPORTED_PROTOCOL_VERSIONS[0]);
  });

  it("新しい版の server/discover にも答える", async () => {
    const answer = await handleMcpMessage(
      { jsonrpc: "2.0", id: 1, method: "server/discover" },
      none(),
    );
    expect(answer.body).toMatchObject({
      result: { protocolVersions: SUPPORTED_PROTOCOL_VERSIONS },
    });
  });

  it("使い方の説明に「消す前に確認する」が入っている", async () => {
    const answer = await handleMcpMessage(
      { jsonrpc: "2.0", id: 1, method: "initialize" },
      none(),
    );
    const result = (answer.body as { result: { instructions: string } }).result;
    expect(result.instructions).toContain("確認");
    expect(result.instructions).toContain("戻せません");
  });

  it("通知には返事をしない(本文なしの 202)", async () => {
    const answer = await handleMcpMessage(
      { jsonrpc: "2.0", method: "notifications/initialized" },
      none(),
    );
    expect(answer).toEqual({ status: 202, body: null });
  });
});

describe("record_meal", () => {
  it("正しい内容なら書き込んで、何を記録したか返す", async () => {
    const record = vi.fn(tools().record);
    const answer = await call(RECORD_MEAL, validMeal, tools({ record }));

    expect(record).toHaveBeenCalledOnce();
    expect(isError(answer)).toBe(false);
    expect(answer.body).toMatchObject({
      result: { structuredContent: { inserted: 2, date: "2026-12-08", mealType: "lunch" } },
    });
    expect(textOf(answer)).toContain("昼食");
  });

  it("中身がおかしければ、書き込まずに理由を返す", async () => {
    const answer = await call(
      RECORD_MEAL,
      { mealType: "midnight", items: [{ name: "卵" }] },
      none(),
    );
    // 通信の失敗ではなく「道具の失敗」。Claude が理由を読んで直せる
    expect(answer.status).toBe(200);
    expect(isError(answer)).toBe(true);
  });
});

describe("list_meals", () => {
  it("引数なしなら今日の分を聞く", async () => {
    const list = vi.fn(tools().list);
    await call(LIST_MEALS, undefined, tools({ list }));
    expect(list).toHaveBeenCalledWith(null);
  });

  it("id つきの読みやすい一覧を返す", async () => {
    const answer = await call(
      LIST_MEALS,
      { date: "2026-12-08" },
      tools({
        list: async () => ({
          ok: true,
          meals: [
            {
              id: SAMPLE_ID,
              meal_date: "2026-12-08",
              meal_type: "lunch",
              food_name: "白米",
              amount_g: 200,
              protein_g: 5,
              fat_g: 0.6,
              carbs_g: 74.2,
              calories: 312,
            },
          ],
        }),
      }),
    );
    const text = textOf(answer);
    expect(text).toContain(SAMPLE_ID);
    expect(text).toContain("白米");
    expect(text).toContain("昼食");
    expect(answer.body).toMatchObject({
      result: { structuredContent: { meals: [{ id: SAMPLE_ID }] } },
    });
  });

  it("何も無ければ、無いと答える", async () => {
    const answer = await call(LIST_MEALS, {}, tools());
    expect(isError(answer)).toBe(false);
    expect(textOf(answer)).toContain("まだありません");
  });

  it("日付の形が違えば断る", async () => {
    const answer = await call(LIST_MEALS, { date: "2026/12/08" }, none());
    expect(isError(answer)).toBe(true);
  });
});

describe("update_meal", () => {
  it("渡した項目だけを DB の列名に直して渡す", async () => {
    const update = vi.fn(tools().update);
    await call(UPDATE_MEAL, { id: SAMPLE_ID, grams: 250 }, tools({ update }));
    expect(update).toHaveBeenCalledWith(SAMPLE_ID, { amount_g: 250 });
  });

  it("量を「分からない」に戻せる", async () => {
    const update = vi.fn(tools().update);
    await call(UPDATE_MEAL, { id: SAMPLE_ID, grams: null }, tools({ update }));
    expect(update).toHaveBeenCalledWith(SAMPLE_ID, { amount_g: null });
  });

  it("id が無い・形がおかしければ、触らずに断る", async () => {
    for (const args of [{ grams: 100 }, { id: "abc", grams: 100 }]) {
      const answer = await call(UPDATE_MEAL, args, none());
      expect(isError(answer)).toBe(true);
      expect(textOf(answer)).toContain("id");
    }
  });

  it("直す項目が 1 つも無ければ断る", async () => {
    const answer = await call(UPDATE_MEAL, { id: SAMPLE_ID }, none());
    expect(isError(answer)).toBe(true);
  });
});

describe("delete_meal", () => {
  it("消したものの名前を返す", async () => {
    const remove = vi.fn(tools().remove);
    const answer = await call(DELETE_MEAL, { id: SAMPLE_ID }, tools({ remove }));
    expect(remove).toHaveBeenCalledWith(SAMPLE_ID);
    expect(textOf(answer)).toContain("白米");
    expect(textOf(answer)).toContain("消しました");
  });

  it("id の形がおかしければ、消さずに断る", async () => {
    const answer = await call(DELETE_MEAL, { id: "さっきのやつ" }, none());
    expect(isError(answer)).toBe(true);
  });

  it("既に無いと言われたら、そのまま理由を伝える", async () => {
    const answer = await call(
      DELETE_MEAL,
      { id: SAMPLE_ID },
      tools({ remove: async () => ({ ok: false, message: "その記録が見つかりませんでした。" }) }),
    );
    expect(isError(answer)).toBe(true);
    expect(textOf(answer)).toContain("見つかりません");
  });
});

describe("壊れた呼び出し", () => {
  it("オブジェクトでなければ断る", async () => {
    for (const bad of [null, "hello", 42]) {
      const answer = await handleMcpMessage(bad, none());
      expect(answer.body).toMatchObject({ error: { code: -32600 } });
    }
  });

  it("method が無ければ断る", async () => {
    const answer = await handleMcpMessage({ jsonrpc: "2.0", id: 1 }, none());
    expect(answer.body).toMatchObject({ error: { code: -32600 } });
  });
});

describe("まとめて送られてきたとき", () => {
  it("1 通ずつ答えて、まとめて返す", async () => {
    const answer = await handleMcpPayload(
      [
        { jsonrpc: "2.0", id: 1, method: "ping" },
        { jsonrpc: "2.0", id: 2, method: "tools/list" },
      ],
      none(),
    );
    expect(answer.status).toBe(200);
    expect(answer.body).toHaveLength(2);
  });

  it("全部が通知なら本文なしの 202", async () => {
    const answer = await handleMcpPayload(
      [{ jsonrpc: "2.0", method: "notifications/initialized" }],
      none(),
    );
    expect(answer).toEqual({ status: 202, body: null });
  });

  it("空の配列は断る", async () => {
    const answer = await handleMcpPayload([], none());
    expect(answer.body).toMatchObject({ error: { code: -32600 } });
  });
});
