import { describe, expect, it } from "vitest";
import {
  compareToGoal,
  goalText,
  hasGoal,
  type NutritionGoal,
  type NutritionTotals,
} from "./nutritionGoal";

/**
 * 目標との差のテスト。
 *
 * いちばん大事なのは「たんぱく質だけ向きが逆」であること。
 * 目標 150g に対して 170g 食べたのは**良いこと**で、
 * カロリー目標 2000 に対して 2200 食べたのとは意味が違う。
 */

const totals = (over: Partial<NutritionTotals> = {}): NutritionTotals => ({
  calories: 0,
  protein: 0,
  fat: 0,
  carbs: 0,
  ...over,
});

const goal = (over: Partial<NutritionGoal> = {}): NutritionGoal => ({
  calories: null,
  protein: null,
  fat: null,
  carbs: null,
  ...over,
});

describe("hasGoal", () => {
  it("1 つでも決まっていれば true", () => {
    expect(hasGoal(goal({ calories: 2000 }))).toBe(true);
    expect(hasGoal(goal({ protein: 150 }))).toBe(true);
  });

  it("何も決まっていなければ false", () => {
    expect(hasGoal(null)).toBe(false);
    expect(hasGoal(goal())).toBe(false);
    expect(hasGoal(goal({ calories: 0 }))).toBe(false);
  });
});

describe("compareToGoal", () => {
  it("決めていない項目は出さない", () => {
    const result = compareToGoal(totals({ calories: 500, fat: 20 }), goal({ calories: 2000 }));
    expect(result.map((p) => p.key)).toEqual(["calories"]);
  });

  it("目標の順番は カロリー → P → F → C", () => {
    const result = compareToGoal(
      totals(),
      goal({ calories: 2000, protein: 150, fat: 60, carbs: 250 }),
    );
    expect(result.map((p) => p.key)).toEqual(["calories", "protein", "fat", "carbs"]);
  });

  it("足りていないときは残りを出す", () => {
    const [p] = compareToGoal(totals({ calories: 1340 }), goal({ calories: 2000 }));
    expect(p.state).toBe("under");
    expect(p.remaining).toBe(660);
    expect(p.over).toBe(0);
    expect(p.percent).toBe(67);
    expect(goalText(p)).toBe("あと 660kcal");
  });

  it("カロリーを超えたら「オーバー」", () => {
    const [p] = compareToGoal(totals({ calories: 2200 }), goal({ calories: 2000 }));
    expect(p.state).toBe("over");
    expect(p.over).toBe(200);
    expect(goalText(p)).toBe("200kcal オーバー");
  });

  it("たんぱく質は超えても「オーバー」にしない(多いほうが良い)", () => {
    const [p] = compareToGoal(totals({ protein: 170 }), goal({ protein: 150 }));
    expect(p.state).toBe("reached");
    expect(p.higherIsBetter).toBe(true);
    expect(goalText(p)).toBe("目標より 20g 多い");
  });

  it("たんぱく質が足りないときはカロリーと同じく「あと」", () => {
    const [p] = compareToGoal(totals({ protein: 90 }), goal({ protein: 150 }));
    expect(p.state).toBe("under");
    expect(goalText(p)).toBe("あと 60g");
  });

  it("ぴったりは「届いた」扱い(上限の項目でも超過にしない)", () => {
    const [p] = compareToGoal(totals({ calories: 2000 }), goal({ calories: 2000 }));
    expect(p.state).toBe("reached");
    expect(goalText(p)).toBe("ちょうど目標");
  });

  it("バーは 100% で止めるが、実際の達成率も残す", () => {
    const [p] = compareToGoal(totals({ calories: 3000 }), goal({ calories: 2000 }));
    expect(p.percent).toBe(100);
    expect(p.rawPercent).toBe(150);
  });

  it("小数は 1 桁に丸める", () => {
    const [p] = compareToGoal(totals({ protein: 100.26 }), goal({ protein: 150 }));
    expect(p.current).toBe(100.3);
    expect(p.remaining).toBe(49.7);
  });

  it("目標が無ければ空", () => {
    expect(compareToGoal(totals({ calories: 500 }), null)).toEqual([]);
    expect(compareToGoal(totals({ calories: 500 }), goal())).toEqual([]);
  });

  it("0 や マイナスの目標は目標として扱わない(0 除算を起こさない)", () => {
    expect(compareToGoal(totals({ calories: 500 }), goal({ calories: 0 }))).toEqual([]);
    expect(compareToGoal(totals({ calories: 500 }), goal({ calories: -100 }))).toEqual([]);
  });
});
