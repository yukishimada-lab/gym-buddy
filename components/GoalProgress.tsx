"use client";

import Link from "next/link";
import { ChevronRight, Target } from "lucide-react";
import {
  compareToGoal,
  goalText,
  type GoalProgress as Progress,
  type NutritionGoal,
  type NutritionTotals,
} from "@/lib/nutritionGoal";

/**
 * その日の合計と、1 日の目標との差。
 *
 * 「合計 1,540kcal」だけでは多いのか少ないのか分からないので、
 * 目標が決めてあるときは「あと 660kcal」までバーで出す。
 *
 * 目標が無いときは、これまでどおり合計だけを出して、
 * 下に目標を決めに行く導線を置く(押し付けない)。
 */

const round1 = (n: number) => Math.round(n * 10) / 10;

/** 項目ごとの色。食事記録の既存の配色に合わせる */
const COLORS: Record<string, { bar: string; text: string; tint: string }> = {
  calories: { bar: "bg-gray-700", text: "text-gray-900", tint: "bg-gray-100" },
  protein: { bar: "bg-red-500", text: "text-red-600", tint: "bg-red-50" },
  fat: { bar: "bg-yellow-500", text: "text-yellow-600", tint: "bg-yellow-50" },
  carbs: { bar: "bg-blue-500", text: "text-blue-600", tint: "bg-blue-50" },
};

/** 超えたときだけ色を変える。たんぱく質は超えても良いので変えない */
function barColor(progress: Progress): string {
  if (progress.state === "over") return "bg-orange-500";
  return COLORS[progress.key]?.bar ?? "bg-gray-700";
}

function Row({ progress }: { progress: Progress }) {
  const color = COLORS[progress.key] ?? COLORS.calories;
  const note = goalText(progress);
  const noteColor =
    progress.state === "over"
      ? "text-orange-600"
      : progress.state === "reached"
        ? "text-green-600"
        : "text-gray-500";

  return (
    <li>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <span className="shrink-0 text-xs font-semibold text-gray-600">
          {progress.label}
        </span>
        <span className="truncate text-xs tabular-nums text-gray-500">
          <span className={`font-bold ${color.text}`}>{progress.current}</span>
          {" / "}
          {progress.target}
          {progress.unit}
        </span>
      </div>
      <div
        className="h-2 w-full overflow-hidden rounded-full bg-gray-200"
        role="progressbar"
        aria-label={`${progress.label}の目標に対する達成率`}
        aria-valuenow={progress.rawPercent}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={`h-full rounded-full ${barColor(progress)}`}
          style={{ width: `${progress.percent}%` }}
        />
      </div>
      <p className={`mt-0.5 text-right text-xs font-semibold ${noteColor}`}>
        {note}
      </p>
    </li>
  );
}

export default function GoalProgress({
  totals,
  goal,
}: {
  totals: NutritionTotals;
  goal: NutritionGoal | null;
}) {
  const rows = compareToGoal(totals, goal);

  if (rows.length === 0) {
    return (
      <Link
        href="/meals/goal"
        className="mt-3 flex items-center justify-center gap-1 rounded-lg border border-dashed border-gray-300 py-2 text-xs font-semibold text-gray-500 active:bg-gray-100"
      >
        <Target aria-hidden size={14} />
        1日の目標を決めると、あとどれだけ食べられるか分かります
        <ChevronRight aria-hidden size={14} />
      </Link>
    );
  }

  return (
    <div className="mt-3 border-t border-gray-100 pt-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1 text-xs font-semibold text-gray-600">
          <Target aria-hidden size={14} />
          1日の目標との差
        </h3>
        <Link
          href="/meals/goal"
          className="shrink-0 text-xs font-semibold text-blue-600 active:opacity-60"
        >
          変更
        </Link>
      </div>
      <ul className="space-y-2.5">
        {rows.map((progress) => (
          <Row key={progress.key} progress={progress} />
        ))}
      </ul>

      {/*
        決め方や避けたいものを書いてあれば、数字のすぐ下に置く。
        毎回は見ないのでたたんでおく。
      */}
      {goal?.memo?.trim() && (
        <details className="mt-3 rounded-lg bg-gray-50 p-2">
          <summary className="cursor-pointer text-xs font-semibold text-gray-600">
            目標メモ
          </summary>
          <p className="mt-1.5 text-xs leading-relaxed whitespace-pre-wrap text-gray-700">
            {goal.memo.trim()}
          </p>
        </details>
      )}
    </div>
  );
}

/** 目標が無いときにも使う、合計だけの表示(呼び出し側の重複を減らす) */
export function totalsOf(logs: {
  protein_g: number | string;
  fat_g: number | string;
  carbs_g: number | string;
  calories: number | string;
}[]): NutritionTotals {
  const sum = logs.reduce(
    (acc, log) => ({
      protein: acc.protein + Number(log.protein_g),
      fat: acc.fat + Number(log.fat_g),
      carbs: acc.carbs + Number(log.carbs_g),
      calories: acc.calories + Number(log.calories),
    }),
    { protein: 0, fat: 0, carbs: 0, calories: 0 },
  );
  return {
    protein: round1(sum.protein),
    fat: round1(sum.fat),
    carbs: round1(sum.carbs),
    calories: round1(sum.calories),
  };
}
