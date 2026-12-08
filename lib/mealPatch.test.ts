import { describe, expect, it } from "vitest";
import {
  normalizeListArgs,
  normalizeMealId,
  normalizeMealPatch,
} from "./mealPatch";

/**
 * 「見る・直す・消す」の入口の検査。
 *
 * 追加と違って既にある記録に触れるので、id を取り違えると
 * 別の記録が消える。id の形は必ず確かめることを固定しておく。
 */

const ID = "3f1c2b4a-5d6e-4f70-8a91-b2c3d4e5f607";

describe("normalizeMealId", () => {
  it("uuid の形なら通す", () => {
    expect(normalizeMealId({ id: ID })).toEqual({ ok: true, value: ID });
  });

  it("前後の空白は落とす", () => {
    expect(normalizeMealId({ id: `  ${ID}  ` })).toEqual({ ok: true, value: ID });
  });

  it("uuid でなければ断る", () => {
    for (const id of ["", "abc", "さっきのラーメン", 123, null, ID.slice(0, -1)]) {
      expect(normalizeMealId({ id }).ok).toBe(false);
    }
  });

  it("id が無ければ断り、探し方を教える", () => {
    const result = normalizeMealId({});
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toContain("list_meals");
  });

  it("オブジェクトでなければ断る", () => {
    expect(normalizeMealId(null).ok).toBe(false);
    expect(normalizeMealId([ID]).ok).toBe(false);
  });
});

describe("normalizeListArgs", () => {
  it("引数なしは今日の分", () => {
    expect(normalizeListArgs(undefined)).toEqual({ ok: true, value: { date: null } });
    expect(normalizeListArgs({})).toEqual({ ok: true, value: { date: null } });
  });

  it("日付を渡せる", () => {
    expect(normalizeListArgs({ date: "2026-12-08" })).toEqual({
      ok: true,
      value: { date: "2026-12-08" },
    });
  });

  it("日付の形が違えば断る", () => {
    expect(normalizeListArgs({ date: "2026/12/08" }).ok).toBe(false);
    expect(normalizeListArgs({ date: "きのう" }).ok).toBe(false);
  });
});

describe("normalizeMealPatch", () => {
  it("渡した項目だけを DB の列名に直す", () => {
    const result = normalizeMealPatch({
      id: ID,
      name: "白米",
      grams: 250,
      calories: 390,
      protein: 6,
      fat: 0.8,
      carbs: 93,
      mealType: "dinner",
      date: "2026-12-07",
    });
    expect(result).toEqual({
      ok: true,
      value: {
        id: ID,
        patch: {
          name: "白米",
          amount_g: 250,
          calories: 390,
          protein_g: 6,
          fat_g: 0.8,
          carbs_g: 93,
          meal_type: "dinner",
          meal_date: "2026-12-07",
        },
      },
    });
  });

  it("渡さなかった項目は patch に入れない", () => {
    const result = normalizeMealPatch({ id: ID, grams: 250 });
    expect(result.ok && result.value.patch).toEqual({ amount_g: 250 });
  });

  it("量は「分からない」に戻せる", () => {
    const result = normalizeMealPatch({ id: ID, grams: null });
    expect(result.ok && result.value.patch).toEqual({ amount_g: null });
  });

  it("桁外れな数値は上限で切る", () => {
    const result = normalizeMealPatch({ id: ID, calories: 999999, protein: 99999 });
    expect(result.ok && result.value.patch).toEqual({
      calories: 20_000,
      protein_g: 2_000,
    });
  });

  it("名前を空にはできない", () => {
    expect(normalizeMealPatch({ id: ID, name: "   " }).ok).toBe(false);
  });

  it("知らない食事の種類は断る", () => {
    expect(normalizeMealPatch({ id: ID, mealType: "midnight" }).ok).toBe(false);
  });

  it("日付の形が違えば断る", () => {
    expect(normalizeMealPatch({ id: ID, date: "2026/12/08" }).ok).toBe(false);
  });

  it("直す項目が 1 つも無ければ断る", () => {
    const result = normalizeMealPatch({ id: ID });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toContain("直す項目");
  });

  it("id の形がおかしければ断る", () => {
    expect(normalizeMealPatch({ id: "abc", grams: 100 }).ok).toBe(false);
  });
});
