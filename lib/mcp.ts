/**
 * Claude の「コネクタ」からアプリを呼べるようにするための受け口(MCP)。
 *
 * 普通の Claude アプリのトークルームは、このアプリの存在を知らない。
 * コネクタとしてここを登録すると、チャットで言った食事が
 * リンクを開かずにそのまま記録に入り、あとから直したり消したりもできる。
 *
 * ■ ここに置いてあるのは「言葉のやりとりの決まり」と「入口の検査」だけ
 *   DB にも Supabase にも触らない。実際の読み書きは route.ts が渡す
 *   MealTools に任せる。こうしておくと、通信なしでテストできる。
 *
 * ■ 触れるのは食事記録だけ
 *   道具は 4 つあるが、どれも meal_logs の中で閉じている。
 *   体重・トレーニング・マイ商品などを見る道具は作っていない。
 *   消すのは 1 件ずつで、まとめ消しの口は無い。
 *
 * ■ 新旧どちらの作法にも答える
 *   MCP は 2026-07-28 版で initialize のやりとりを廃止し、
 *   代わりに server/discover と、リクエストごとの _meta に変わった。
 *   どちらで話しかけてくるか分からないので、両方に答える。
 *   足りない _meta を理由に断ることはしない(断る理由がないため)。
 */

import { MAX_IMPORT_ITEMS, normalizeImportRequest } from "./mealImport";
import {
  normalizeListArgs,
  normalizeMealId,
  normalizeMealPatch,
} from "./mealPatch";

export const SERVER_NAME = "gym-buddy";
export const SERVER_VERSION = "2.0.0";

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

export const RECORD_MEAL = "record_meal";
export const LIST_MEALS = "list_meals";
export const UPDATE_MEAL = "update_meal";
export const DELETE_MEAL = "delete_meal";

/**
 * コネクタ越しの Claude に渡す使い方の説明。
 *
 * とくに「消す前に確認する」ことを書いておく。
 * 消した記録は戻せないので、取り違えたときの被害が大きい。
 */
export const INSTRUCTIONS = [
  "gym-buddy は個人用の食事・トレーニング記録アプリです。",
  "このコネクタで触れるのは食事記録だけです。",
  "体重やトレーニングの記録は見ることも変えることもできません。",
  "",
  "ユーザーが食べたものを話したら、品目ごとに重さとカロリー・PFC を見積もって record_meal で記録してください。",
  "日付を省略すると日本時間の今日になります。過去の日を指定するときだけ date を渡してください。",
  "",
  "直す・消すときは、先に list_meals でその日の記録を見て id を調べてください。",
  "消すのは 1 件ずつです。消す前に、どれを消すのかユーザーに確認してください(消した記録は戻せません)。",
].join("\n");

const ITEM_NUMBERS: Record<string, string> = {
  grams: "重さ(g)。分からなければ省略してよい(外食など)",
  calories: "カロリー(kcal)",
  protein: "たんぱく質(g)",
  fat: "脂質(g)",
  carbs: "炭水化物(g)",
};

const numberFields = (keys: string[]) =>
  Object.fromEntries(
    keys.map((key) => [
      key,
      { type: "number", minimum: 0, description: ITEM_NUMBERS[key] },
    ]),
  );

const MEAL_TYPE_FIELD = {
  type: "string",
  enum: ["breakfast", "lunch", "dinner", "snack"],
  description: "朝食 / 昼食 / 夕食 / 間食",
};

const DATE_FIELD = {
  type: "string",
  pattern: "^\\d{4}-\\d{2}-\\d{2}$",
  description: "YYYY-MM-DD",
};

const ID_FIELD = {
  type: "string",
  description: "list_meals が返した記録の id",
};

/** Claude に見せる道具。ここに無いことはできない */
export const TOOLS = [
  {
    name: RECORD_MEAL,
    title: "食事を記録する",
    description:
      "gym-buddy の食事記録に、食べたものを追加します。" +
      "品目ごとに名前とカロリー・PFC を渡してください。",
    inputSchema: {
      type: "object",
      properties: {
        mealType: MEAL_TYPE_FIELD,
        date: {
          ...DATE_FIELD,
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
              ...numberFields(["grams", "calories", "protein", "fat", "carbs"]),
            },
            required: ["name", "calories", "protein", "fat", "carbs"],
          },
        },
      },
      required: ["mealType", "items"],
    },
  },
  {
    name: LIST_MEALS,
    title: "その日の食事記録を見る",
    description:
      "指定した日の食事記録を返します(1 日分だけ)。" +
      "直したり消したりするのに必要な id もここで分かります。",
    inputSchema: {
      type: "object",
      properties: {
        date: {
          ...DATE_FIELD,
          description: "YYYY-MM-DD。省略すると日本時間の今日",
        },
      },
    },
  },
  {
    name: UPDATE_MEAL,
    title: "食事記録を直す",
    description:
      "食事記録を 1 件だけ直します。渡した項目だけが変わり、" +
      "渡さなかった項目はそのまま残ります。" +
      "先に list_meals で id を調べてください。",
    inputSchema: {
      type: "object",
      properties: {
        id: ID_FIELD,
        name: { type: "string", description: "品目名" },
        mealType: MEAL_TYPE_FIELD,
        date: { ...DATE_FIELD, description: "YYYY-MM-DD(別の日に移すとき)" },
        ...numberFields(["grams", "calories", "protein", "fat", "carbs"]),
      },
      required: ["id"],
    },
  },
  {
    name: DELETE_MEAL,
    title: "食事記録を消す",
    description:
      "食事記録を 1 件だけ消します(まとめ消しはできません)。" +
      "先に list_meals で id を調べ、どれを消すのかユーザーに確認してから呼んでください。" +
      "消した記録は戻せません。",
    inputSchema: {
      type: "object",
      properties: { id: ID_FIELD },
      required: ["id"],
    },
  },
];

/** 記録 1 件。Claude に見せる形 */
export type MealLine = {
  id: string;
  meal_date: string;
  meal_type: string;
  food_name: string;
  amount_g: number | null;
  protein_g: number;
  fat_g: number;
  carbs_g: number;
  calories: number;
};

type Done<T> = ({ ok: true } & T) | { ok: false; message: string };

/**
 * 実際の読み書き。route.ts が Supabase につないだものを渡す。
 * 検査はこのファイル側で済ませてから呼ぶ。
 */
export type MealTools = {
  record: (
    args: unknown,
  ) => Promise<Done<{ inserted: number; date: string; mealType: string }>>;
  list: (date: string | null) => Promise<Done<{ meals: MealLine[] }>>;
  update: (
    id: string,
    patch: Record<string, unknown>,
  ) => Promise<Done<{ name: string }>>;
  remove: (id: string) => Promise<Done<{ name: string }>>;
};

/** HTTP で返すもの。body が null なら本文なし(通知への 202) */
export type McpResponse = { status: number; body: unknown | null };

type Message = {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
};

const MEAL_LABELS: Record<string, string> = {
  breakfast: "朝食",
  lunch: "昼食",
  dinner: "夕食",
  snack: "間食",
};

function mealLabel(mealType: string): string {
  return MEAL_LABELS[mealType] ?? mealType;
}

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

/** 道具がうまくいったことを返す */
function toolSuccess(
  id: unknown,
  text: string,
  structured?: Record<string, unknown>,
): McpResponse {
  return result(id, {
    content: [{ type: "text", text }],
    ...(structured ? { structuredContent: structured } : {}),
    isError: false,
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
  tools: MealTools,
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
      return callTool(id, params, tools);

    // 持っていない機能は、空の一覧ではなく「無い」と答える
    default:
      return failure(id, -32601, `Method not found: ${method}`, 404);
  }
}

async function callTool(
  id: unknown,
  params: unknown,
  tools: MealTools,
): Promise<McpResponse> {
  const asked =
    typeof params === "object" && params !== null
      ? (params as { name?: unknown; arguments?: unknown })
      : {};
  const args = asked.arguments;

  switch (asked.name) {
    case RECORD_MEAL:
      return record(id, args, tools);
    case LIST_MEALS:
      return list(id, args, tools);
    case UPDATE_MEAL:
      return update(id, args, tools);
    case DELETE_MEAL:
      return remove(id, args, tools);
    default:
      return failure(id, -32602, `Unknown tool: ${String(asked.name)}`);
  }
}

async function record(
  id: unknown,
  args: unknown,
  tools: MealTools,
): Promise<McpResponse> {
  // 中身の検査はリンク版と同じ関数を使う(上限も同じ)。
  // ここで弾いたものは「通信の失敗」ではなく「道具の失敗」として返す。
  // そうすると Claude が理由を読んで直せる。
  const checked = normalizeImportRequest(args);
  if (!checked.ok) {
    return toolFailure(id, `記録できませんでした: ${checked.error}`);
  }

  const written = await tools.record(args);
  if (!written.ok) {
    return toolFailure(id, `記録できませんでした: ${written.message}`);
  }

  return toolSuccess(
    id,
    `${written.date} の${mealLabel(written.mealType)}に ${written.inserted} 品目を記録しました。`,
    {
      inserted: written.inserted,
      date: written.date,
      mealType: written.mealType,
    },
  );
}

async function list(
  id: unknown,
  args: unknown,
  tools: MealTools,
): Promise<McpResponse> {
  const checked = normalizeListArgs(args);
  if (!checked.ok) {
    return toolFailure(id, `読み込めませんでした: ${checked.error}`);
  }

  const found = await tools.list(checked.value.date);
  if (!found.ok) {
    return toolFailure(id, `読み込めませんでした: ${found.message}`);
  }

  if (found.meals.length === 0) {
    return toolSuccess(id, "その日の食事記録はまだありません。", { meals: [] });
  }

  const lines = found.meals.map(
    (meal) =>
      `- [${meal.id}] ${mealLabel(meal.meal_type)}: ${meal.food_name}` +
      `${meal.amount_g ? ` ${meal.amount_g}g` : ""}` +
      ` / ${meal.calories}kcal P${meal.protein_g} F${meal.fat_g} C${meal.carbs_g}`,
  );

  return toolSuccess(
    id,
    `${found.meals[0].meal_date} の食事記録(${found.meals.length} 件)\n${lines.join("\n")}`,
    { meals: found.meals },
  );
}

async function update(
  id: unknown,
  args: unknown,
  tools: MealTools,
): Promise<McpResponse> {
  const checked = normalizeMealPatch(args);
  if (!checked.ok) {
    return toolFailure(id, `直せませんでした: ${checked.error}`);
  }

  const changed = await tools.update(checked.value.id, checked.value.patch);
  if (!changed.ok) {
    return toolFailure(id, `直せませんでした: ${changed.message}`);
  }

  return toolSuccess(id, `「${changed.name}」を直しました。`, {
    id: checked.value.id,
    name: changed.name,
  });
}

async function remove(
  id: unknown,
  args: unknown,
  tools: MealTools,
): Promise<McpResponse> {
  const checked = normalizeMealId(args);
  if (!checked.ok) {
    return toolFailure(id, `消せませんでした: ${checked.error}`);
  }

  const deleted = await tools.remove(checked.value);
  if (!deleted.ok) {
    return toolFailure(id, `消せませんでした: ${deleted.message}`);
  }

  return toolSuccess(id, `「${deleted.name}」を消しました。`, {
    id: checked.value,
    name: deleted.name,
  });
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
  tools: MealTools,
): Promise<McpResponse> {
  if (!Array.isArray(payload)) {
    return handleMcpMessage(payload, tools);
  }
  if (payload.length === 0) {
    return failure(null, -32600, "Invalid Request");
  }

  const answers = await Promise.all(
    payload.map((message) => handleMcpMessage(message, tools)),
  );
  const bodies = answers
    .filter((answer) => answer.body !== null)
    .map((answer) => answer.body);

  if (bodies.length === 0) return { status: 202, body: null };
  // まとめて答えるときは、1 通でも通ったなら 200 で返す
  return { status: 200, body: bodies };
}
