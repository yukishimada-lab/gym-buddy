/**
 * 1 週間ぶんの摂取カロリー。
 *
 * 1 日の数字だけ見ていると、食べすぎた日と足りなかった日が
 * ならされているかどうかが分からない。週で見れば分かる。
 *
 * ■ 平均は「記録のある日」だけで出す
 *   まだ記録していない日を 0 として平均に入れると、
 *   週のはじめほど「全然足りていない」ように見えてしまう。
 *   それは事実ではなく、ただ入力していないだけなので外す。
 *
 * ■ 週は日曜はじまり
 *   アプリのカレンダー(lib/date.ts の calendarCells)に合わせている。
 */

import { formatDate, parseDate } from "./date";

export type DayTotal = {
  date: string;
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
  /** その日に記録が 1 件でもあるか */
  recorded: boolean;
};

export type WeekSummary = {
  from: string;
  to: string;
  days: DayTotal[];
  /** 記録のある日の合計 */
  total: number;
  /** 記録のある日の平均(記録が無ければ 0) */
  average: number;
  /** 平均を出すのに使った日数 */
  recordedDays: number;
  /** グラフの高さを決めるための最大値(目標も含めて収まるようにする) */
  peak: number;
};

/** その日を含む週(日曜はじまり)の 7 日ぶんの日付 */
export function weekDays(dateStr: string): string[] {
  const base = parseDate(dateStr);
  const sunday = new Date(base);
  sunday.setDate(base.getDate() - base.getDay());
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(sunday);
    d.setDate(sunday.getDate() + i);
    return formatDate(d);
  });
}

type LogLike = {
  meal_date: string;
  calories: number | string;
  protein_g: number | string;
  fat_g: number | string;
  carbs_g: number | string;
};

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * その週の 1 日ごとの合計をまとめる。
 *
 * logs はその週のぶんだけ渡す想定だが、別の日が混ざっていても
 * 週の外の行は黙って無視する(呼び出し側の取り方に依存しない)。
 */
export function buildWeek(
  dateStr: string,
  logs: LogLike[],
  target: number | null = null,
): WeekSummary {
  const dates = weekDays(dateStr);
  const byDate = new Map<string, DayTotal>(
    dates.map((date) => [
      date,
      { date, calories: 0, protein: 0, fat: 0, carbs: 0, recorded: false },
    ]),
  );

  for (const log of logs) {
    const day = byDate.get(log.meal_date);
    if (!day) continue;
    day.calories += Number(log.calories) || 0;
    day.protein += Number(log.protein_g) || 0;
    day.fat += Number(log.fat_g) || 0;
    day.carbs += Number(log.carbs_g) || 0;
    day.recorded = true;
  }

  const days = dates.map((date) => {
    const day = byDate.get(date)!;
    return {
      ...day,
      calories: round1(day.calories),
      protein: round1(day.protein),
      fat: round1(day.fat),
      carbs: round1(day.carbs),
    };
  });

  const recorded = days.filter((d) => d.recorded);
  const total = round1(recorded.reduce((sum, d) => sum + d.calories, 0));
  const recordedDays = recorded.length;
  const average = recordedDays === 0 ? 0 : Math.round(total / recordedDays);

  // バーの高さの基準。目標線も枠の中に収めたいので、目標も候補に入れる。
  const highest = Math.max(0, ...days.map((d) => d.calories), target ?? 0);

  return {
    from: dates[0],
    to: dates[6],
    days,
    total,
    average,
    recordedDays,
    peak: highest === 0 ? 1 : highest,
  };
}
