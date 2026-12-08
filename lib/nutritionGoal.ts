/**
 * 1 日の栄養目標と、その日の合計との差。
 *
 * 「合計 1,540kcal」だけ見せられても、多いのか少ないのかが分からない。
 * 目標を決めてあるなら「あと 660kcal」「80g オーバー」まで出す。
 *
 * ■ 項目によって「超えていいか」が違う
 *   たんぱく質は**下限**として使うことが多い(足りないのが問題)。
 *   カロリー・脂質・炭水化物は**上限**として使うことが多い(超えるのが問題)。
 *   同じ「120%」でも意味が逆になるので、分けて扱う。
 *
 * ■ 目標は決めた項目だけでよい
 *   「カロリーとたんぱく質だけ決める」が普通にあるので、
 *   空の項目はそもそも表示しない。
 */

/** 栄養目標(すべて任意。決めたものだけ入る) */
export type NutritionGoal = {
  calories: number | null;
  protein: number | null;
  fat: number | null;
  carbs: number | null;
  /** 決め方や避けたい食べもののメモ。数字と一緒に画面に出す */
  memo?: string | null;
};

export type NutritionTotals = {
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
};

/** 数字で比べられる項目だけ。memo は含めない */
export type GoalKey = keyof NutritionTotals;

/**
 * under  … まだ目標に届いていない(たんぱく質なら「足りない」)
 * reached… 目標に届いた(たんぱく質で使う)
 * over   … 目標を超えた(カロリー・脂質・炭水化物で使う)
 */
export type GoalState = "under" | "reached" | "over";

export type GoalProgress = {
  key: GoalKey;
  label: string;
  unit: string;
  current: number;
  target: number;
  /** 目標までの残り。超えていれば 0 */
  remaining: number;
  /** 超過分。超えていなければ 0 */
  over: number;
  /** 0〜100 に丸めた達成率(バーの長さ用) */
  percent: number;
  /** 丸めていない達成率(100 を超えることがある) */
  rawPercent: number;
  state: GoalState;
  /** たんぱく質だけ true。多いほうが良い項目 */
  higherIsBetter: boolean;
};

const FIELDS: {
  key: GoalKey;
  label: string;
  unit: string;
  higherIsBetter: boolean;
}[] = [
  { key: "calories", label: "カロリー", unit: "kcal", higherIsBetter: false },
  { key: "protein", label: "タンパク質", unit: "g", higherIsBetter: true },
  { key: "fat", label: "脂質", unit: "g", higherIsBetter: false },
  { key: "carbs", label: "炭水化物", unit: "g", higherIsBetter: false },
];

const round1 = (n: number) => Math.round(n * 10) / 10;

/** 目標が 1 つでも決まっているか */
export function hasGoal(goal: NutritionGoal | null): boolean {
  if (!goal) return false;
  return FIELDS.some((f) => {
    const target = goal[f.key];
    return typeof target === "number" && target > 0;
  });
}

/**
 * 目標と合計を突き合わせる。
 * 決まっていない項目は結果に入らない(画面にも出さない)。
 */
export function compareToGoal(
  totals: NutritionTotals,
  goal: NutritionGoal | null,
): GoalProgress[] {
  if (!goal) return [];

  const progress: GoalProgress[] = [];
  for (const field of FIELDS) {
    const target = goal[field.key];
    if (typeof target !== "number" || !(target > 0)) continue;

    const current = totals[field.key];
    const diff = round1(current - target);

    progress.push({
      key: field.key,
      label: field.label,
      unit: field.unit,
      current: round1(current),
      target: round1(target),
      remaining: diff < 0 ? Math.abs(diff) : 0,
      over: diff > 0 ? diff : 0,
      percent: Math.min(100, Math.round((current / target) * 100)),
      rawPercent: Math.round((current / target) * 100),
      state: stateOf(diff, field.higherIsBetter),
      higherIsBetter: field.higherIsBetter,
    });
  }
  return progress;
}

function stateOf(diff: number, higherIsBetter: boolean): GoalState {
  if (diff < 0) return "under";
  // ちょうど目標ぴったりは「届いた」扱い。
  // 上限として使う項目でも、ぴったりを「超過」と言うのはおかしいため。
  if (diff === 0) return "reached";
  return higherIsBetter ? "reached" : "over";
}

/** 画面に出す一言(「あと 660kcal」「80g オーバー」) */
export function goalText(progress: GoalProgress): string {
  if (progress.over > 0) {
    return progress.higherIsBetter
      ? `目標より ${progress.over}${progress.unit} 多い`
      : `${progress.over}${progress.unit} オーバー`;
  }
  if (progress.remaining > 0) {
    return `あと ${progress.remaining}${progress.unit}`;
  }
  return "ちょうど目標";
}
