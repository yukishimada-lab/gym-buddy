import { describe, expect, it } from "vitest";
import {
  emptyItemForm,
  expandedSetCount,
  expandedSetValues,
  formFields,
  formatRoutineItem,
  hasTargetValues,
  toItemForm,
  toItemValues,
} from "./routineItem";

/**
 * ルーティンの目標値を、記録のしかたに合わせて扱えているかのテスト。
 *
 * もともとの不具合は「ルーティンだけが重量・回数・セットのままだった」こと。
 * 早歩き(距離+時間)が「10回 × 1set」と出て、
 * ワイドチンニング(補助 × 回数)が「重量(kg)」として聞かれていた。
 * 同じことが起きないよう、種目ごとに出す欄と表示をここで固定する。
 */

const item = (over: Record<string, unknown> = {}) => ({
  default_weight_kg: null as number | null,
  default_reps: 0,
  default_sets: 1,
  default_duration_sec: 0,
  default_distance_m: 0,
  ...over,
});

const keys = (m: Parameters<typeof formFields>[0]) =>
  formFields(m).map((f) => f.key);

describe("formFields", () => {
  it("重量 × 回数 は 重量・回数・セット", () => {
    expect(keys("weight")).toEqual(["weight", "reps", "sets"]);
  });

  it("補助 × 回数 も同じ欄だが、名前が「補助」になる", () => {
    expect(keys("assist")).toEqual(["weight", "reps", "sets"]);
    expect(formFields("assist")[0].label).toBe("補助(kg)");
    expect(formFields("weight")[0].label).toBe("重量(kg)");
  });

  it("回数のみ は 重量を聞かない", () => {
    expect(keys("reps")).toEqual(["reps", "sets"]);
  });

  it("時間 は 分だけ。セットは聞かない", () => {
    expect(keys("time")).toEqual(["minutes"]);
  });

  it("距離 + 時間 は km と分。セットは聞かない", () => {
    expect(keys("cardio")).toEqual(["km", "minutes"]);
  });
});

describe("formatRoutineItem", () => {
  it("重量 × 回数", () => {
    expect(
      formatRoutineItem("weight", item({ default_weight_kg: 80, default_reps: 10, default_sets: 3 })),
    ).toBe("80kg × 10回 × 3set");
  });

  it("補助 × 回数(補助と分かる書き方にする)", () => {
    expect(
      formatRoutineItem("assist", item({ default_weight_kg: 30, default_reps: 8, default_sets: 2 })),
    ).toBe("補助30kg × 8回 × 2set");
  });

  it("回数のみ", () => {
    expect(formatRoutineItem("reps", item({ default_reps: 20, default_sets: 3 }))).toBe(
      "20回 × 3set",
    );
  });

  it("時間 は set を付けない", () => {
    expect(formatRoutineItem("time", item({ default_duration_sec: 180 }))).toBe("3分");
  });

  it("距離 + 時間 は「5km / 30分」。回数も set も出さない", () => {
    const text = formatRoutineItem(
      "cardio",
      item({ default_distance_m: 5000, default_duration_sec: 1800 }),
    );
    expect(text).toBe("5km / 30分");
    expect(text).not.toContain("回");
    expect(text).not.toContain("set");
  });

  it("有酸素で回数とセットが残っていても表示に出さない(元の不具合)", () => {
    const text = formatRoutineItem(
      "cardio",
      item({ default_reps: 10, default_sets: 1, default_duration_sec: 1800 }),
    );
    expect(text).toBe("30分");
  });
});

describe("toItemValues", () => {
  it("重量 × 回数 はそのまま入る", () => {
    expect(
      toItemValues("weight", { weight: "80", reps: "10", sets: "3", minutes: "", km: "" }),
    ).toEqual({
      default_weight_kg: 80,
      default_reps: 10,
      default_sets: 3,
      default_duration_sec: 0,
      default_distance_m: 0,
    });
  });

  it("重量が空なら null(前回の記録を使う合図)", () => {
    const values = toItemValues("weight", {
      weight: "",
      reps: "10",
      sets: "3",
      minutes: "",
      km: "",
    });
    expect(values.default_weight_kg).toBeNull();
  });

  it("使わない欄に値が残っていても捨てる(種目を選び直したとき)", () => {
    // 有酸素なのに、前に選んでいた種目の重量・回数が残っている状態
    const values = toItemValues("cardio", {
      weight: "80",
      reps: "10",
      sets: "3",
      minutes: "30",
      km: "5",
    });
    expect(values).toEqual({
      default_weight_kg: null,
      default_reps: 0,
      default_sets: 1,
      default_duration_sec: 1800,
      default_distance_m: 5000,
    });
  });

  it("時間・有酸素のセット数は必ず 1", () => {
    expect(
      toItemValues("time", { weight: "", reps: "", sets: "3", minutes: "3", km: "" })
        .default_sets,
    ).toBe(1);
  });

  it("分と km は秒と m に直す", () => {
    const values = toItemValues("cardio", {
      weight: "",
      reps: "",
      sets: "1",
      minutes: "30",
      km: "5.5",
    });
    expect(values.default_duration_sec).toBe(1800);
    expect(values.default_distance_m).toBe(5500);
  });

  it("マイナスの重量は 0 にする", () => {
    expect(
      toItemValues("weight", { weight: "-10", reps: "10", sets: "3", minutes: "", km: "" })
        .default_weight_kg,
    ).toBe(0);
  });
});

describe("toItemForm", () => {
  it("書いて読み戻しても同じ値になる", () => {
    const values = toItemValues("cardio", {
      weight: "",
      reps: "",
      sets: "1",
      minutes: "30",
      km: "5",
    });
    const form = toItemForm("cardio", values);
    expect(form.minutes).toBe("30");
    expect(form.km).toBe("5");
  });

  it("0 の時間・距離は空欄にする(0 と打たれているように見せない)", () => {
    const form = toItemForm("weight", item({ default_weight_kg: 80, default_reps: 10 }));
    expect(form.minutes).toBe("");
    expect(form.km).toBe("");
  });
});

describe("emptyItemForm", () => {
  it("重量 × 回数 は 10回 × 3set から始める", () => {
    expect(emptyItemForm("weight")).toMatchObject({ reps: "10", sets: "3" });
  });

  it("時間・有酸素は 1 本から始める", () => {
    expect(emptyItemForm("time").sets).toBe("1");
    expect(emptyItemForm("cardio").sets).toBe("1");
  });

  it("有酸素は分だけ入れておき、距離は任意にする", () => {
    expect(emptyItemForm("cardio")).toMatchObject({ minutes: "30", km: "" });
  });
});

describe("展開するとき", () => {
  it("時間・有酸素は、古い行が 3set でも 1 本にする", () => {
    expect(expandedSetCount("cardio", { default_sets: 3 })).toBe(1);
    expect(expandedSetCount("time", { default_sets: 3 })).toBe(1);
  });

  it("重量・回数の種目はセット数ぶん作る(0 なら 1 本)", () => {
    expect(expandedSetCount("weight", { default_sets: 3 })).toBe(3);
    expect(expandedSetCount("weight", { default_sets: 0 })).toBe(1);
  });

  it("目標値が入っているかの判断は、種目によって見る場所が違う", () => {
    expect(hasTargetValues("weight", item({ default_weight_kg: 80 }))).toBe(true);
    expect(hasTargetValues("weight", item())).toBe(false);
    // 有酸素は重量ではなく時間・距離を見る
    expect(hasTargetValues("cardio", item({ default_duration_sec: 1800 }))).toBe(true);
    expect(hasTargetValues("cardio", item({ default_distance_m: 5000 }))).toBe(true);
    expect(hasTargetValues("cardio", item())).toBe(false);
  });

  it("展開する値は、使わない欄を 0 にする", () => {
    expect(
      expandedSetValues("cardio", item({ default_weight_kg: 80, default_reps: 10, default_duration_sec: 1800 })),
    ).toEqual({ weight_kg: 0, reps: 0, duration_sec: 1800, distance_m: 0 });
  });

  it("補助つきの種目は補助の重さを重量として入れる", () => {
    expect(
      expandedSetValues("assist", item({ default_weight_kg: 30, default_reps: 8 })),
    ).toEqual({ weight_kg: 30, reps: 8, duration_sec: 0, distance_m: 0 });
  });
});
