import { describe, expect, it } from "vitest";
import { buildWeek, weekDays } from "./weekStats";

/**
 * 週ごとの摂取カロリーのテスト。
 *
 * いちばん大事なのは「まだ記録していない日を平均に混ぜない」こと。
 * 0 として混ぜると、週のはじめほど足りていないように見えてしまい、
 * 見るたびに嘘の数字を出すことになる。
 */

const log = (meal_date: string, calories: number) => ({
  meal_date,
  calories,
  protein_g: 10,
  fat_g: 5,
  carbs_g: 20,
});

describe("weekDays", () => {
  it("日曜はじまりの 7 日を返す", () => {
    // 2026-12-08 は火曜日
    expect(weekDays("2026-12-08")).toEqual([
      "2026-12-06",
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
      "2026-12-11",
      "2026-12-12",
    ]);
  });

  it("日曜を渡したらその日が先頭になる", () => {
    expect(weekDays("2026-12-06")[0]).toBe("2026-12-06");
  });

  it("土曜を渡したらその日が最後になる", () => {
    expect(weekDays("2026-12-12")[6]).toBe("2026-12-12");
  });

  it("月をまたいでも崩れない", () => {
    expect(weekDays("2027-01-01")).toEqual([
      "2026-12-27",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ]);
  });
});

describe("buildWeek", () => {
  it("日ごとに合計する", () => {
    const week = buildWeek("2026-12-08", [
      log("2026-12-07", 800),
      log("2026-12-07", 1200),
      log("2026-12-08", 1500),
    ]);
    expect(week.days[1]).toMatchObject({ date: "2026-12-07", calories: 2000, recorded: true });
    expect(week.days[2]).toMatchObject({ date: "2026-12-08", calories: 1500, recorded: true });
  });

  it("記録の無い日は 0 で、recorded は false", () => {
    const week = buildWeek("2026-12-08", [log("2026-12-08", 1500)]);
    expect(week.days[0]).toMatchObject({ calories: 0, recorded: false });
  });

  it("平均は記録のある日だけで出す", () => {
    const week = buildWeek("2026-12-08", [
      log("2026-12-07", 2000),
      log("2026-12-08", 1600),
    ]);
    // 7 日ではなく 2 日で割る
    expect(week.recordedDays).toBe(2);
    expect(week.total).toBe(3600);
    expect(week.average).toBe(1800);
  });

  it("1 件も無ければ平均は 0(0 で割らない)", () => {
    const week = buildWeek("2026-12-08", []);
    expect(week.recordedDays).toBe(0);
    expect(week.average).toBe(0);
    expect(week.peak).toBe(1);
  });

  it("週の外の記録は無視する", () => {
    const week = buildWeek("2026-12-08", [
      log("2026-12-08", 1500),
      log("2026-11-30", 9999),
      log("2027-01-05", 9999),
    ]);
    expect(week.total).toBe(1500);
    expect(week.recordedDays).toBe(1);
  });

  it("バーの基準には目標も入れる(目標線がはみ出さないように)", () => {
    const week = buildWeek("2026-12-08", [log("2026-12-08", 1200)], 2000);
    expect(week.peak).toBe(2000);
  });

  it("実績が目標を超えていれば実績のほうを基準にする", () => {
    const week = buildWeek("2026-12-08", [log("2026-12-08", 2600)], 2000);
    expect(week.peak).toBe(2600);
  });

  it("小数は 1 桁に丸める", () => {
    const week = buildWeek("2026-12-08", [
      { meal_date: "2026-12-08", calories: 100.26, protein_g: 1.26, fat_g: 0, carbs_g: 0 },
    ]);
    expect(week.days[2].calories).toBe(100.3);
    expect(week.days[2].protein).toBe(1.3);
  });

  it("from と to は週の両端", () => {
    const week = buildWeek("2026-12-08", []);
    expect(week.from).toBe("2026-12-06");
    expect(week.to).toBe("2026-12-12");
  });
});
