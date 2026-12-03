import { describe, expect, it } from "vitest";
import {
  compareMetrics,
  defaultMeasurementFor,
  formatDelta,
  formatDuration,
  formatSet,
  metricsFor,
  metersToKm,
  minutesToSeconds,
  normalizeMeasurement,
  secondsToMinutes,
  summaryLineFor,
  usesField,
} from "./measurement";

/**
 * 種目ごとの記録のしかたのテスト。
 *
 * とくに「補助は軽いほど強い」を取り違えると、弱くなったときに
 * 「伸びた」と出てしまう。そこを固定しておく。
 */

describe("normalizeMeasurement", () => {
  it("未設定や知らない値は、これまでどおりの『重量 × 回数』に寄せる", () => {
    expect(normalizeMeasurement(null)).toBe("weight");
    expect(normalizeMeasurement(undefined)).toBe("weight");
    expect(normalizeMeasurement("")).toBe("weight");
    expect(normalizeMeasurement("なんだこれ")).toBe("weight");
  });

  it("知っている値はそのまま通す", () => {
    expect(normalizeMeasurement("assist")).toBe("assist");
    expect(normalizeMeasurement("cardio")).toBe("cardio");
  });
});

describe("defaultMeasurementFor", () => {
  it("有酸素の種目は『距離 + 時間』を初期値にする", () => {
    expect(defaultMeasurementFor("有酸素")).toBe("cardio");
  });

  it("それ以外は『重量 × 回数』", () => {
    expect(defaultMeasurementFor("胸")).toBe("weight");
    expect(defaultMeasurementFor(null)).toBe("weight");
  });
});

describe("usesField", () => {
  it("記録のしかたごとに、使う入力欄が変わる", () => {
    expect(usesField("weight", "weight")).toBe(true);
    expect(usesField("weight", "distance")).toBe(false);
    expect(usesField("time", "duration")).toBe(true);
    expect(usesField("time", "reps")).toBe(false);
    expect(usesField("cardio", "distance")).toBe(true);
    expect(usesField("cardio", "weight")).toBe(false);
  });
});

describe("単位の変換", () => {
  it("分 ↔ 秒", () => {
    expect(minutesToSeconds("30")).toBe(1800);
    expect(minutesToSeconds("1.5")).toBe(90);
    expect(minutesToSeconds("")).toBe(0);
    expect(secondsToMinutes(1800)).toBe("30");
    expect(secondsToMinutes(90)).toBe("1.5");
    expect(secondsToMinutes(0)).toBe("");
  });

  it("km ↔ m", () => {
    expect(metersToKm(5000)).toBe("5");
    expect(metersToKm(5500)).toBe("5.5");
    expect(metersToKm(0)).toBe("");
  });

  it("負の値は 0 にする(入力ミスで変な記録を残さない)", () => {
    expect(minutesToSeconds("-5")).toBe(0);
  });
});

describe("formatDuration", () => {
  it("読める形にする", () => {
    expect(formatDuration(1800)).toBe("30分");
    expect(formatDuration(3900)).toBe("1時間5分");
    expect(formatDuration(45)).toBe("45秒");
    expect(formatDuration(0)).toBe("0分");
  });
});

describe("formatSet", () => {
  it("補助つきは『補助30kg × 10回』と書く", () => {
    expect(formatSet("assist", { weight_kg: 30, reps: 10 })).toBe(
      "補助30kg × 10回",
    );
  });

  it("補助 0 は『補助なし』(自力でできた、という意味になる)", () => {
    expect(formatSet("assist", { weight_kg: 0, reps: 8 })).toBe(
      "補助なし × 8回",
    );
  });

  it("有酸素は距離と時間を並べる", () => {
    expect(formatSet("cardio", { distance_m: 5000, duration_sec: 1800 })).toBe(
      "5km / 30分",
    );
  });

  it("重量 × 回数はこれまでどおり", () => {
    expect(formatSet("weight", { weight_kg: 80, reps: 10 })).toBe(
      "80kg × 10回",
    );
  });
});

describe("metricsFor", () => {
  it("補助は『いちばん軽い補助』を見て、軽いほど良いとする", () => {
    const metrics = metricsFor("assist", [
      { weight_kg: 40, reps: 10 },
      { weight_kg: 30, reps: 8 },
      { weight_kg: 35, reps: 6 },
    ]);
    const lightest = metrics[0];
    expect(lightest.label).toBe("最小の補助");
    expect(lightest.value).toBe(30);
    // ここが肝: 補助は軽いほど強い
    expect(lightest.higherIsBetter).toBe(false);
  });

  it("補助つきは総ボリュームを出さない(多いほど弱いので意味がない)", () => {
    const labels = metricsFor("assist", [{ weight_kg: 30, reps: 10 }]).map(
      (m) => m.label,
    );
    expect(labels).not.toContain("量");
    expect(labels).toContain("回数");
  });

  it("重量つきは最大重量と総ボリューム、どちらも多いほど良い", () => {
    const metrics = metricsFor("weight", [
      { weight_kg: 80, reps: 10 },
      { weight_kg: 90, reps: 5 },
    ]);
    expect(metrics[0].label).toBe("最大");
    expect(metrics[0].value).toBe(90);
    expect(metrics[1].label).toBe("量");
    expect(metrics[1].value).toBe(80 * 10 + 90 * 5);
    expect(metrics.every((m) => m.higherIsBetter)).toBe(true);
  });

  it("重量が 0 の自重種目は、回数で見る", () => {
    const metrics = metricsFor("weight", [
      { weight_kg: 0, reps: 10 },
      { weight_kg: 0, reps: 8 },
    ]);
    expect(metrics).toHaveLength(1);
    expect(metrics[0].label).toBe("回数");
    expect(metrics[0].value).toBe(18);
  });

  it("有酸素は距離と時間を合計する", () => {
    const metrics = metricsFor("cardio", [
      { distance_m: 3000, duration_sec: 900 },
      { distance_m: 2000, duration_sec: 600 },
    ]);
    expect(metrics[0].text).toBe("5km");
    expect(metrics[1].text).toBe("25分");
  });

  it("距離を入れていない有酸素は、時間だけ出す", () => {
    const metrics = metricsFor("cardio", [{ duration_sec: 1200 }]);
    expect(metrics).toHaveLength(1);
    expect(metrics[0].label).toBe("時間");
  });

  it("記録が無ければ何も返さない", () => {
    expect(metricsFor("weight", [])).toEqual([]);
  });
});

describe("summaryLineFor", () => {
  it("筋トレはセット数から書く", () => {
    const line = summaryLineFor("weight", [
      { weight_kg: 80, reps: 10 },
      { weight_kg: 80, reps: 10 },
    ]);
    expect(line).toContain("2セット");
    expect(line).toContain("最大 80kg");
  });

  it("有酸素はセット数を出さない(1 本走っただけでセット数は意味がない)", () => {
    const line = summaryLineFor("cardio", [
      { distance_m: 5000, duration_sec: 1800 },
    ]);
    expect(line).not.toContain("セット");
    expect(line).toContain("5km");
  });
});

describe("compareMetrics", () => {
  it("補助が減ったら『良くなった』と判定する(ここを間違えると逆に出る)", () => {
    const changes = compareMetrics(
      "assist",
      [{ weight_kg: 20, reps: 10 }],
      [{ weight_kg: 30, reps: 10 }],
    );
    const assist = changes[0];
    expect(assist.metric.label).toBe("最小の補助");
    expect(assist.direction).toBe("down"); // 数値は減っている
    expect(assist.improved).toBe(true); // でも「良くなった」
    expect(assist.delta).toBe(10);
  });

  it("補助が増えたら『悪くなった』と判定する", () => {
    const changes = compareMetrics(
      "assist",
      [{ weight_kg: 40, reps: 10 }],
      [{ weight_kg: 30, reps: 10 }],
    );
    expect(changes[0].direction).toBe("up");
    expect(changes[0].improved).toBe(false);
  });

  it("重量は増えたら『良くなった』(これまでどおり)", () => {
    const changes = compareMetrics(
      "weight",
      [{ weight_kg: 85, reps: 10 }],
      [{ weight_kg: 80, reps: 10 }],
    );
    expect(changes[0].direction).toBe("up");
    expect(changes[0].improved).toBe(true);
  });

  it("前回の記録が無ければ、増減なしとして返す", () => {
    const changes = compareMetrics(
      "weight",
      [{ weight_kg: 80, reps: 10 }],
      null,
    );
    expect(changes.every((c) => c.improved === null)).toBe(true);
  });

  it("有酸素は距離が伸びたら『良くなった』", () => {
    const changes = compareMetrics(
      "cardio",
      [{ distance_m: 6000, duration_sec: 1800 }],
      [{ distance_m: 5000, duration_sec: 1800 }],
    );
    expect(changes[0].metric.label).toBe("距離");
    expect(changes[0].improved).toBe(true);
    expect(formatDelta(changes[0].metric, changes[0].delta)).toBe("1km");
  });
});
