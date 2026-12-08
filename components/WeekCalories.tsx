"use client";

import { CalendarRange } from "lucide-react";
import { WEEKDAY_LABELS, isFuture, parseDate } from "@/lib/date";
import type { WeekSummary } from "@/lib/weekStats";

/**
 * その週の摂取カロリー。
 *
 * 1 日ずつ見ていると、食べすぎた日と足りなかった日が
 * ならされているのかが分からないので、週でも見られるようにした。
 *
 * ■ バーはそのまま日付の切り替えボタンになっている
 *   「昨日どうだったかな」で棒を押せばその日に飛べる。
 *   わざわざカレンダーを開き直さずに済む。
 *
 * ■ 平均は「記録のある日」だけ
 *   まだ入力していない日を 0 として混ぜると、
 *   週のはじめほど足りていないように見えてしまう(lib/weekStats.ts)。
 */

/** バーの最大の高さ(px)。小さい画面でも窮屈にならない範囲 */
const BAR_MAX = 64;

export default function WeekCalories({
  week,
  selected,
  target,
  onPick,
}: {
  week: WeekSummary;
  /** いま開いている日。太字で示す */
  selected: string;
  /** 1 日のカロリー目標(決めていなければ null) */
  target: number | null;
  onPick: (date: string) => void;
}) {
  const diff = target && week.average ? week.average - target : null;

  return (
    <div className="mb-4 rounded-xl bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h2 className="flex shrink-0 items-center gap-1 text-sm font-semibold text-gray-600">
          <CalendarRange aria-hidden size={14} />
          この週のカロリー
        </h2>
        <span className="truncate text-xs text-gray-400">
          {label(week.from)} 〜 {label(week.to)}
        </span>
      </div>

      <ul className="mb-3 flex items-end gap-1">
        {week.days.map((day) => {
          const height = Math.round((day.calories / week.peak) * BAR_MAX);
          const isSelected = day.date === selected;
          const future = isFuture(day.date);
          const over = target != null && day.calories > target;

          return (
            <li key={day.date} className="min-w-0 flex-1">
              <button
                type="button"
                onClick={() => onPick(day.date)}
                disabled={future}
                aria-label={`${label(day.date)} ${
                  day.recorded ? `${Math.round(day.calories)}kcal` : "記録なし"
                }`}
                aria-current={isSelected ? "date" : undefined}
                className={`flex w-full flex-col items-center gap-1 rounded-lg px-0.5 py-1 active:bg-gray-100 disabled:opacity-30 ${
                  isSelected ? "bg-gray-100" : ""
                }`}
              >
                <span className="text-[10px] tabular-nums text-gray-400">
                  {day.recorded ? Math.round(day.calories) : "–"}
                </span>
                {/* 棒そのもの。下揃えにしたいので外枠の高さを固定する */}
                <span
                  aria-hidden
                  className="flex w-full items-end justify-center"
                  style={{ height: BAR_MAX }}
                >
                  <span
                    className={`w-full rounded-sm ${
                      day.recorded
                        ? over
                          ? "bg-orange-400"
                          : "bg-blue-500"
                        : "bg-gray-200"
                    }`}
                    style={{ height: Math.max(day.recorded ? 3 : 2, height) }}
                  />
                </span>
                <span
                  className={`text-[10px] ${
                    isSelected ? "font-bold text-gray-900" : "text-gray-500"
                  }`}
                >
                  {WEEKDAY_LABELS[parseDate(day.date).getDay()]}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {week.recordedDays === 0 ? (
        <p className="text-center text-xs text-gray-500">
          この週はまだ記録がありません。
        </p>
      ) : (
        <div className="border-t border-gray-100 pt-2">
          <div className="flex items-baseline justify-between gap-2">
            <span className="shrink-0 text-xs text-gray-500">
              記録のある{week.recordedDays}日の平均
            </span>
            <span className="truncate text-right">
              <span className="text-base font-bold tabular-nums">
                {week.average}
              </span>
              <span className="text-xs text-gray-500"> kcal</span>
            </span>
          </div>
          {/* 「-97」だけだと何に対する差か分からないので、目標も一緒に書く */}
          {diff != null && (
            <p
              className={`mt-0.5 text-right text-xs font-semibold ${
                diff > 0 ? "text-orange-600" : "text-gray-500"
              }`}
            >
              1日{target}kcal に対して {diff > 0 ? "+" : ""}
              {diff}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** 「12/8」。週の範囲と読み上げに使う */
function label(dateStr: string): string {
  const d = parseDate(dateStr);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}
