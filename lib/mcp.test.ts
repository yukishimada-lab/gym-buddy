import { describe, expect, it, vi } from "vitest";
import {
  handleMcpMessage,
  handleMcpPayload,
  RECORD_MEAL,
  SUPPORTED_PROTOCOL_VERSIONS,
  TOOLS,
  type RecordMeal,
} from "./mcp";

/**
 * コネクタ(MCP)のやりとりのテスト。
 *
 * 相手は Claude のクラウドなので、こちらから試しづらい。
 * 「決まりどおりの形で答えているか」をここで固定しておく。
 *
 * とくに大事なのは次の 2 つ。
 *  - 生えている道具が record_meal 1 つだけであること
 *    (増えると、できることが増えてしまう)
 *  - 書き込みに失敗したとき、通信の失敗ではなく
 *    「道具の失敗」として理由を返すこと(Claude が読んで直せる)
 */

const good: RecordMeal = async () => ({
  ok: true,
  inserted: 2,
  date: "2026-12-07",
  mealType: "lunch",
});

const never: RecordMeal = async () => {
  throw new Error("呼ばれてはいけない");
};

const validArgs = {
  mealType: "lunch",
  items: [
    { name: "白米", grams: 200, calories: 312, protein: 5, fat: 0.6, carbs: 74.2 },
    { name: "卵", grams: 50, calories: 76, protein: 6.2, fat: 5.2, carbs: 0.2 },
  ],
};

const call = (args: unknown, record: RecordMeal = good) =>
  handleMcpMessage(
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: RECORD_MEAL, arguments: args } },
    record,
  );

describe("道具は record_meal 1 つだけ", () => {
  it("生えている道具が増えていない", () => {
    expect(TOOLS.map((t) => t.name)).toEqual([RECORD_MEAL]);
  });

  it("知らない道具は断る", async () => {
    const answer = await handleMcpMessage(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "delete_everything", arguments: {} },
      },
      never,
    );
    expect(answer.body).toMatchObject({
      error: { code: -32602, message: expect.stringContaining("delete_everything") },
    });
  });

  it("持っていない機能は「無い」と答える(空の一覧を返さない)", async () => {
    for (const method of ["resources/list", "prompts/list", "sampling/createMessage"]) {
      const answer = await handleMcpMessage({ jsonrpc: "2.0", id: 1, method }, never);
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
      never,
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
      never,
    );
    const result = (answer.body as { result: { protocolVersion: string } }).result;
    expect(result.protocolVersion).toBe(SUPPORTED_PROTOCOL_VERSIONS[0]);
  });

  it("新しい版の server/discover にも答える", async () => {
    const answer = await handleMcpMessage(
      { jsonrpc: "2.0", id: 1, method: "server/discover" },
      never,
    );
    expect(answer.body).toMatchObject({
      result: { protocolVersions: SUPPORTED_PROTOCOL_VERSIONS },
    });
  });

  it("通知には返事をしない(本文なしの 202)", async () => {
    const answer = await handleMcpMessage(
      { jsonrpc: "2.0", method: "notifications/initialized" },
      never,
    );
    expect(answer).toEqual({ status: 202, body: null });
  });

  it("tools/list で道具の説明を返す", async () => {
    const answer = await handleMcpMessage(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      never,
    );
    const result = (answer.body as { result: { tools: { name: string }[] } }).result;
    expect(result.tools).toHaveLength(1);
    expect(result.tools[0].name).toBe(RECORD_MEAL);
  });
});

describe("食事を記録する", () => {
  it("正しい内容なら書き込んで、何を記録したか返す", async () => {
    const record = vi.fn(good);
    const answer = await call(validArgs, record);

    expect(record).toHaveBeenCalledOnce();
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({
      result: {
        isError: false,
        structuredContent: { inserted: 2, date: "2026-12-07", mealType: "lunch" },
      },
    });
    const text = (answer.body as { result: { content: { text: string }[] } }).result
      .content[0].text;
    expect(text).toContain("昼食");
    expect(text).toContain("2 品目");
  });

  it("中身がおかしければ、書き込まずに理由を返す", async () => {
    const record = vi.fn(never);
    const answer = await call({ mealType: "midnight", items: [{ name: "卵" }] }, record);

    expect(record).not.toHaveBeenCalled();
    // 通信の失敗ではなく「道具の失敗」。Claude が理由を読んで直せる
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ result: { isError: true } });
  });

  it("鍵が違うときも、理由を読める形で返す", async () => {
    const answer = await call(validArgs, async () => ({
      ok: false,
      message: "連携トークンが正しくありません。",
    }));
    expect(answer.body).toMatchObject({ result: { isError: true } });
    const text = (answer.body as { result: { content: { text: string }[] } }).result
      .content[0].text;
    expect(text).toContain("連携トークン");
  });
});

describe("壊れた呼び出し", () => {
  it("オブジェクトでなければ断る", async () => {
    for (const bad of [null, "hello", 42]) {
      const answer = await handleMcpMessage(bad, never);
      expect(answer.body).toMatchObject({ error: { code: -32600 } });
    }
  });

  it("method が無ければ断る", async () => {
    const answer = await handleMcpMessage({ jsonrpc: "2.0", id: 1 }, never);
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
      never,
    );
    expect(answer.status).toBe(200);
    expect(answer.body).toHaveLength(2);
  });

  it("全部が通知なら本文なしの 202", async () => {
    const answer = await handleMcpPayload(
      [{ jsonrpc: "2.0", method: "notifications/initialized" }],
      never,
    );
    expect(answer).toEqual({ status: 202, body: null });
  });

  it("空の配列は断る", async () => {
    const answer = await handleMcpPayload([], never);
    expect(answer.body).toMatchObject({ error: { code: -32600 } });
  });
});
