/**
 * Claude の「コネクタ」からアプリを呼べるようにするための受け口(MCP)。
 *
 * 普通の Claude アプリのトークルームは、このアプリの存在を知らない。
 * コネクタとしてここを登録すると、チャットで言った食事が
 * リンクを開かずにそのまま記録に入るようになる。
 *
 * ■ ここに置いてあるのは「言葉のやりとりの決まり」だけ
 *   DB にも Supabase にも触らない。実際の書き込みは route.ts が渡す
 *   recordMeal に任せる。こうしておくと、通信なしでテストできる。
 *
 * ■ 新旧どちらの作法にも答える
 *   MCP は 2026-07-28 版で initialize のやりとりを廃止し、
 *   代わりに server/discover と、リクエストごとの _meta に変わった。
 *   どちらで話しかけてくるか分からないので、両方に答える。
 *   足りない _meta を理由に断ることはしない(断る理由がないため)。
 */

import { MAX_IMPORT_ITEMS, normalizeImportRequest } from "./mealImport";

export const SERVER_NAME = "gym-buddy";
export const SERVER_VERSION = "1.0.0";

/** 新しい順。知らない版を言われたら、こちらの一番新しい版で答える */
export const SUPPORTED_PROTOCOL_VERSIONS = [
  "2026-07-28",
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
];

/** tools/list の結果をどれだけ使い回してよいか(5 分) */
const LIST_TTL_MS = 300_000;

/** 唯一の道具の名前。これ以外は生やさない */
export const RECORD_MEAL = "record_meal";

/**
 * コネクタ越しの Claude に渡す使い方の説明。
 * 「黙って栄養素を作文する」のではなく、分かる範囲で埋めてもらう。
 */
export const INSTRUCTIONS = [
  "gym-buddy は個人用の食事・トレーニング記録アプリです。",
  `このコネクタでできるのは「食事を追加すること」だけです(${RECORD_MEAL})。`,
  "記録を読むことも、消すことも、体重やトレーニングを見ることもできません。",
  "ユーザーが食べたものを話したら、品目ごとに重さとカロリー・PFC を見積もって記録してください。",
  "日付を省略すると日本時間の今日になります。過去の日を指定するときだけ date を渡してください。",
].join("\n");

const NUMBER_FIELDS: Record<string, { description: string }> = {
  grams: { description: "重さ(g)。分からなければ省略してよい(外食など)" },
  calories: { description: "カロリー(kcal)" },
  protein: { description: "たんぱく質(g)" },
  fat: { description: "脂質(g)" },
  carbs: { description: "炭水化物(g)" },
};

/** Claude に見せる道具の説明 */
export const TOOLS = [
  {
    name: RECORD_MEAL,
    title: "食事を記録する",
    description:
      "gym-buddy の食事記録に、食べたものを追加します。" +
      "品目ごとに名前とカロリー・PFC を渡してください。" +
      "追加しかできません(読み取り・削除はできません)。",
    inputSchema: {
      type: "object",
      properties: {
        mealType: {
          type: "string",
          enum: ["breakfast", "lunch", "dinner", "snack"],
          description: "朝食 / 昼食 / 夕食 / 間食",
        },
        date: {
          type: "string",
          pattern: "^\\d{4}-\\d{2}-\\d{2}$",
          description:
            "YYYY-MM-DD。省略すると日本時間の今日。過去の日を記録するときだけ指定する",
        },
        items: {
          type: "array",
          minItems: 1,
          maxItems: MAX_IMPORT_ITEMS,
          description: `食べたものの一覧(最大 ${MAX_IMPORT_ITEMS} 品目)`,
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "品目名(例: 白米、ゆで卵)" },
              ...Object.fromEntries(
                Object.entries(NUMBER_FIELDS).map(([key, spec]) => [
                  key,
                  { type: "number", minimum: 0, description: spec.description },
                ]),
              ),
            },
            required: ["name", "calories", "protein", "fat", "carbs"],
          },
        },
      },
      required: ["mealType", "items"],
    },
  },
];

/** 実際の書き込み。route.ts が Supabase につないだものを渡す */
export type RecordMeal = (args: unknown) => Promise<RecordMealResult>;

export type RecordMealResult =
  | { ok: true; inserted: number; date: string; mealType: string }
  | { ok: false; message: string };

/** HTTP で返すもの。body が null なら本文なし(通知への 202) */
export type McpResponse = { status: number; body: unknown | null };

type Message = {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
};

function result(id: unknown, value: Record<string, unknown>): McpResponse {
  return {
    status: 200,
    // resultType は新しい版の必須項目。古い版の相手は読み飛ばすだけなので、
    // 常に付けておけば両方に通じる。
    body: { jsonrpc: "2.0", id, result: { resultType: "complete", ...value } },
  };
}

function failure(
  id: unknown,
  code: number,
  message: string,
  status = 400,
  data?: unknown,
): McpResponse {
  return {
    status,
    body: {
      jsonrpc: "2.0",
      id: id ?? null,
      error: data === undefined ? { code, message } : { code, message, data },
    },
  };
}

/** 道具が失敗したことを「会話の内容」として返す(通信の失敗ではない) */
function toolFailure(id: unknown, message: string): McpResponse {
  return result(id, {
    content: [{ type: "text", text: message }],
    isError: true,
  });
}

/** 相手が名乗った版に合わせる。知らない版なら、こちらの一番新しい版を返す */
function agreedVersion(params: unknown): string {
  const asked =
    typeof params === "object" && params !== null
      ? (params as { protocolVersion?: unknown }).protocolVersion
      : undefined;
  if (typeof asked === "string" && SUPPORTED_PROTOCOL_VERSIONS.includes(asked)) {
    return asked;
  }
  return SUPPORTED_PROTOCOL_VERSIONS[0];
}

const CAPABILITIES = { tools: {} };
const SERVER_INFO = {
  name: SERVER_NAME,
  title: "gym-buddy(食事記録)",
  version: SERVER_VERSION,
};

/**
 * 1 通のメッセージに答える。
 *
 * 返り値の body が null なら、本文なしで 202 を返すこと(通知への返事)。
 */
export async function handleMcpMessage(
  message: unknown,
  recordMeal: RecordMeal,
): Promise<McpResponse> {
  if (typeof message !== "object" || message === null || Array.isArray(message)) {
    return failure(null, -32600, "Invalid Request");
  }

  const { id, method, params } = message as Message;

  if (typeof method !== "string") {
    return failure(id, -32600, "Invalid Request");
  }

  // id が無いものは通知。返事をしてはいけない決まりなので、本文なしで受け取る
  if (id === undefined || id === null) {
    return { status: 202, body: null };
  }

  switch (method) {
    case "initialize":
      return result(id, {
        protocolVersion: agreedVersion(params),
        capabilities: CAPABILITIES,
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });

    // 2026-07-28 版で initialize の代わりになったもの
    case "server/discover":
      return result(id, {
        protocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
        capabilities: CAPABILITIES,
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });

    case "ping":
      return result(id, {});

    case "tools/list":
      return result(id, {
        tools: TOOLS,
        ttlMs: LIST_TTL_MS,
        cacheScope: "private",
      });

    case "tools/call":
      return callTool(id, params, recordMeal);

    // 持っていない機能は、空の一覧ではなく「無い」と答える
    default:
      return failure(id, -32601, `Method not found: ${method}`, 404);
  }
}

async function callTool(
  id: unknown,
  params: unknown,
  recordMeal: RecordMeal,
): Promise<McpResponse> {
  const asked =
    typeof params === "object" && params !== null
      ? (params as { name?: unknown; arguments?: unknown })
      : {};

  if (asked.name !== RECORD_MEAL) {
    return failure(id, -32602, `Unknown tool: ${String(asked.name)}`);
  }

  // 中身の検査はリンク版と同じ関数を使う(上限も同じ)。
  // ここで弾いたものは「通信の失敗」ではなく「道具の失敗」として返す。
  // そうすると Claude が理由を読んで直せる。
  const checked = normalizeImportRequest(asked.arguments);
  if (!checked.ok) {
    return toolFailure(id, `記録できませんでした: ${checked.error}`);
  }

  const written = await recordMeal(asked.arguments);
  if (!written.ok) {
    return toolFailure(id, `記録できませんでした: ${written.message}`);
  }

  const summary =
    `${written.date} の${mealLabel(written.mealType)}に ` +
    `${written.inserted} 品目を記録しました。`;

  return result(id, {
    content: [{ type: "text", text: summary }],
    structuredContent: {
      inserted: written.inserted,
      date: written.date,
      mealType: written.mealType,
    },
    isError: false,
  });
}

function mealLabel(mealType: string): string {
  const labels: Record<string, string> = {
    breakfast: "朝食",
    lunch: "昼食",
    dinner: "夕食",
    snack: "間食",
  };
  return labels[mealType] ?? mealType;
}

/**
 * 届いた本文 1 回分に答える。
 *
 * 古い版(2024-11-05)はメッセージをまとめて送ってくることがあるので、
 * 配列で来た場合もほどいて 1 通ずつ答える。
 * 答えるものが 1 つも無ければ(全部が通知なら)本文なしの 202 を返す。
 */
export async function handleMcpPayload(
  payload: unknown,
  recordMeal: RecordMeal,
): Promise<McpResponse> {
  if (!Array.isArray(payload)) {
    return handleMcpMessage(payload, recordMeal);
  }
  if (payload.length === 0) {
    return failure(null, -32600, "Invalid Request");
  }

  const answers = await Promise.all(
    payload.map((message) => handleMcpMessage(message, recordMeal)),
  );
  const bodies = answers
    .filter((answer) => answer.body !== null)
    .map((answer) => answer.body);

  if (bodies.length === 0) return { status: 202, body: null };
  // まとめて答えるときは、1 通でも通ったなら 200 で返す
  return { status: 200, body: bodies };
}
