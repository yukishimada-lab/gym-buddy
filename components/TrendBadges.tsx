"use client";

import { ArrowDown, ArrowUp, Minus, type LucideIcon } from "lucide-react";
import { VIZ } from "@/lib/viz";
import { formatShortDateLabel } from "@/lib/date";
import {
  compareMetrics,
  formatDelta,
  metricsFor,
  type Measurement,
  type MetricChange,
  type SetValues,
} from "@/lib/measurement";

/**
 * 同じ種目の「前回の記録」と比べた伸び / 落ちの表示。
 *
 * 何を比べるかは種目の記録のしかたで変わる(lib/measurement.ts)。
 *   重量 × 回数 … 最大重量 と 総ボリューム
 *   補助 × 回数 … いちばん軽い補助 と 合計回数
 *   回数のみ   … 合計回数
 *   時間       … 合計時間
 *   距離 + 時間 … 合計距離 と 合計時間
 *
 * 色は「数値が増えたか」ではなく「良くなったか」で決める。
 * 補助の重さだけは減ったほうが強いので、減って青になる。
 * 色だけに頼らないよう、矢印と差分の数値も必ず併記する。
 */

const STYLE: Record<
  "good" | "bad" | "same",
  { color: string; background: string; word: string }
> = {
  good: { color: VIZ.up, background: VIZ.upTint, word: "良くなった" },
  bad: { color: VIZ.down, background: VIZ.downTint, word: "落ちた" },
  same: { color: VIZ.textSecondary, background: "#f3f3f1", word: "変化なし" },
};

const ARROW: Record<MetricChange["direction"], LucideIcon> = {
  up: ArrowUp,
  down: ArrowDown,
  same: Minus,
};

function Badge({ change }: { change: MetricChange }) {
  const tone =
    change.improved === null ? "same" : change.improved ? "good" : "bad";
  const style = STYLE[tone];
  const Arrow = ARROW[change.direction];
  const sign =
    change.direction === "up" ? "+" : change.direction === "down" ? "−" : "±";
  const deltaText =
    change.direction === "same"
      ? "前回と同じ"
      : `前回比 ${sign}${formatDelta(change.metric, change.delta)}`;

  return (
    <span
      className="inline-flex items-baseline gap-1 rounded-lg px-2 py-1 text-xs"
      style={{ backgroundColor: style.background, color: style.color }}
    >
      <span className="font-normal opacity-80">{change.metric.label}</span>
      <span className="font-bold tabular-nums">{change.metric.text}</span>
      <Arrow aria-hidden size={12} strokeWidth={2.5} />
      <span className="tabular-nums">{deltaText}</span>
      <span className="sr-only">({style.word})</span>
    </span>
  );
}

export default function TrendBadges({
  measurement,
  sets,
  previous,
}: {
  measurement: Measurement;
  sets: SetValues[];
  /** 前回の記録。無ければ null(色を付けずに数値だけ出す) */
  previous: { date: string; sets: SetValues[] } | null;
}) {
  const metrics = metricsFor(measurement, sets);

  if (metrics.length === 0) {
    return (
      <p className="mt-1.5 text-xs" style={{ color: VIZ.muted }}>
        まだ数値が入っていません
      </p>
    );
  }

  if (!previous) {
    return (
      <p className="mt-1.5 text-xs" style={{ color: VIZ.muted }}>
        {metrics.map((m) => `${m.label} ${m.text}`).join(" ・ ")}
        (前回の記録なし)
      </p>
    );
  }

  const changes = compareMetrics(measurement, sets, previous.sets);

  return (
    <div className="mt-1.5">
      <div className="flex flex-wrap gap-1">
        {changes.map((change) => (
          <Badge key={change.metric.label} change={change} />
        ))}
      </div>
      <p className="mt-1 text-xs" style={{ color: VIZ.muted }}>
        前回 {formatShortDateLabel(previous.date)} と比較
      </p>
    </div>
  );
}
