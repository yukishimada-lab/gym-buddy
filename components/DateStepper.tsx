"use client";

import { useRef } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { formatDateLabel, isFuture, isToday, shiftDate } from "@/lib/date";

/**
 * 日付を 1 日ずつ動かすところ。
 *
 * 「昨日のを見たい」のためにカレンダーを開き直すのは面倒なので、
 * 左右のボタンと、横にスワイプする操作の両方で動かせるようにした。
 *
 * ■ 未来には進まない
 *   まだ来ていない日の食事記録を開いても何も無く、
 *   そこから戻る操作が増えるだけなので、今日より先には行かせない。
 *
 * ■ スワイプの向き
 *   写真アプリと同じで、左へ払うと次(翌日)、右へ払うと前(前日)。
 *   縦に動かしているとき(画面スクロール)は反応させない。
 */

/** これ以上動いたらスワイプとみなす距離(px) */
const SWIPE_THRESHOLD = 48;

export default function DateStepper({
  date,
  onChange,
}: {
  date: string;
  onChange: (date: string) => void;
}) {
  const start = useRef<{ x: number; y: number } | null>(null);

  const go = (days: number) => {
    const next = shiftDate(date, days);
    if (isFuture(next)) return;
    onChange(next);
  };

  const onTouchStart = (e: React.TouchEvent) => {
    const touch = e.touches[0];
    start.current = { x: touch.clientX, y: touch.clientY };
  };

  const onTouchEnd = (e: React.TouchEvent) => {
    const from = start.current;
    start.current = null;
    if (!from) return;

    const touch = e.changedTouches[0];
    const dx = touch.clientX - from.x;
    const dy = touch.clientY - from.y;

    // 縦の動きのほうが大きければスクロール。日付は動かさない
    if (Math.abs(dx) < SWIPE_THRESHOLD || Math.abs(dx) <= Math.abs(dy)) return;
    go(dx < 0 ? 1 : -1);
  };

  const atToday = isToday(date);
  const nextBlocked = isFuture(shiftDate(date, 1));

  return (
    <div
      data-tour="meals-date"
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      className="mb-4 rounded-xl bg-white p-2 shadow-sm select-none"
    >
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => go(-1)}
          aria-label="前の日へ"
          className="shrink-0 rounded-lg p-2 text-gray-600 active:bg-gray-100"
        >
          <ChevronLeft aria-hidden size={22} />
        </button>

        <div className="min-w-0 flex-1 text-center">
          <p className="truncate text-sm font-bold">{formatDateLabel(date)}</p>
          <p className="text-xs text-gray-400">
            {atToday ? "今日" : "左右に払っても移動できます"}
          </p>
        </div>

        <button
          type="button"
          onClick={() => go(1)}
          disabled={nextBlocked}
          aria-label="次の日へ"
          className="shrink-0 rounded-lg p-2 text-gray-600 active:bg-gray-100 disabled:opacity-25"
        >
          <ChevronRight aria-hidden size={22} />
        </button>
      </div>

      <div className="mt-1 flex items-center gap-2">
        {/*
          日付を直接選びたいとき用。見た目は小さく置いて、
          ふだんは左右の操作で済むようにしている。
        */}
        <label className="flex min-w-0 flex-1 items-center gap-1 rounded-lg border border-gray-200 px-2 py-1.5">
          <CalendarDays aria-hidden size={14} className="shrink-0 text-gray-400" />
          <span className="sr-only">日付を選ぶ</span>
          <input
            type="date"
            value={date}
            max={new Date().toLocaleDateString("sv-SE")}
            onChange={(e) => e.target.value && onChange(e.target.value)}
            className="w-0 min-w-0 flex-1 bg-transparent text-xs text-gray-600"
          />
        </label>

        {!atToday && (
          <button
            type="button"
            onClick={() => onChange(new Date().toLocaleDateString("sv-SE"))}
            className="shrink-0 rounded-lg bg-gray-100 px-3 py-1.5 text-xs font-semibold text-gray-700 active:opacity-70"
          >
            今日へ
          </button>
        )}
      </div>
    </div>
  );
}
