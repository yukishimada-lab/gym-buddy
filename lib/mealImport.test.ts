import { describe, expect, it } from "vitest";
import {
  decodeMealImport,
  encodeMealImport,
  importTotals,
  MAX_IMPORT_ITEMS,
  type MealImport,
} from "./mealImport";

/**
 * チャットからの取り込みリンクのテスト。
 *
 * 壊れたリンクや桁外れな値で、おかしな記録が作られないことを固定する。
 * (取り込みは下書きに入るだけで保存はされないが、
 *  見直す側が混乱しないよう入口で弾いておく)
 */

const sample: MealImport = {
  mealType: "lunch",
  date: "2026-12-06",
  items: [
    {
      name: "白米",
      grams: 200,
      calories: 312,
      protein: 5,
      fat: 0.6,
      carbs: 74.2,
    },
    {
      name: "豚ロースソテー",
      grams: 100,
      calories: 235,
      protein: 19.3,
      fat: 16.5,
      carbs: 2,
    },
  ],
};

describe("encodeMealImport / decodeMealImport", () => {
  it("書いて読み戻すと同じ内容になる", () => {
    expect(decodeMealImport(encodeMealImport(sample))).toEqual(sample);
  });

  it("URL に載せられる文字だけを使う", () => {
    expect(encodeMealImport(sample)).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("日本語の品目名が壊れない", () => {
    const encoded = encodeMealImport({
      mealType: null,
      date: null,
      items: [
        {
          name: "鶏むね肉(皮なし)",
          grams: 150,
          calories: 165,
          protein: 34,
          fat: 2,
          carbs: 0,
        },
      ],
    });
    expect(decodeMealImport(encoded)?.items[0].name).toBe("鶏むね肉(皮なし)");
  });

  it("食事の種類と日付は省略できる(画面の選択をそのまま使う)", () => {
    const decoded = decodeMealImport(
      encodeMealImport({ ...sample, mealType: null, date: null }),
    );
    expect(decoded?.mealType).toBeNull();
    expect(decoded?.date).toBeNull();
    expect(decoded?.items).toHaveLength(2);
  });
});

describe("decodeMealImport の防御", () => {
  it("空・壊れた値は null(画面では何も起きない)", () => {
    expect(decodeMealImport(null)).toBeNull();
    expect(decodeMealImport("")).toBeNull();
    expect(decodeMealImport("!!!notbase64!!!")).toBeNull();
    expect(decodeMealImport(btoa("just text"))).toBeNull();
  });

  it("品目が 1 つも無ければ null", () => {
    expect(decodeMealImport(btoa(JSON.stringify({ i: [] })))).toBeNull();
  });

  it("名前の無い品目は捨てる", () => {
    const encoded = toUrl({
      i: [
        { n: "", k: 100 },
        { n: "卵", k: 80 },
      ],
    });
    const decoded = decodeMealImport(encoded);
    expect(decoded?.items).toHaveLength(1);
    expect(decoded?.items[0].name).toBe("卵");
  });

  it("桁外れな数値は上限で切る", () => {
    const encoded = toUrl({
      i: [
        { n: "謎の食品", g: 999999, k: 999999, p: 99999, f: 99999, c: 99999 },
      ],
    });
    const item = decodeMealImport(encoded)!.items[0];
    expect(item.grams).toBe(10_000);
    expect(item.calories).toBe(20_000);
    expect(item.protein).toBe(2_000);
  });

  it("マイナスや数値でない値は 0 にする", () => {
    const encoded = toUrl({ i: [{ n: "謎", g: -50, k: "abc", p: null }] });
    const item = decodeMealImport(encoded)!.items[0];
    expect(item.grams).toBeNull();
    expect(item.calories).toBe(0);
    expect(item.protein).toBe(0);
  });

  it("品目が多すぎるときは上限までにする", () => {
    const many = Array.from({ length: 50 }, (_, i) => ({
      n: `品目${i}`,
      k: 10,
    }));
    const decoded = decodeMealImport(toUrl({ i: many }));
    expect(decoded?.items).toHaveLength(MAX_IMPORT_ITEMS);
  });

  it("知らない食事の種類・おかしな日付は使わない", () => {
    const decoded = decodeMealImport(
      toUrl({ m: "midnight", d: "2026/12/06", i: [{ n: "卵", k: 80 }] }),
    );
    expect(decoded?.mealType).toBeNull();
    expect(decoded?.date).toBeNull();
  });
});

describe("importTotals", () => {
  it("品目の合計を出す", () => {
    expect(importTotals(sample.items)).toEqual({
      calories: 547,
      protein: 24.3,
      fat: 17.1,
      carbs: 76.2,
    });
  });
});

/** テスト用に、短い形のオブジェクトをそのままリンクの文字列にする */
function toUrl(packed: unknown): string {
  const json = JSON.stringify(packed);
  const bytes = new TextEncoder().encode(json);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
