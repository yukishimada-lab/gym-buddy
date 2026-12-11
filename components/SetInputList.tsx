"use client";

import type { SetInput } from "@/lib/types";
import { Plus, X } from "lucide-react";
import {
  countsSets as measurementCountsSets,
  metricsFor,
  nextInput,
  usesField,
  type Measurement,
  type SetField,
} from "@/lib/measurement";

/**
 * セットごとの数値を入力する欄。記録の追加フォームと編集フォームの両方から使う。
 *
 * 出す欄は種目の「記録のしかた」で変わる(lib/measurement.ts)。
 *   重量 × 回数 … kg / 回
 *   補助 × 回数 … 補助kg / 回
 *   回数のみ   … 回
 *   時間       … 分
 *   距離 + 時間 … km / 分
 *
 * 数値の欄は触ると中身が全選択される。初期値が入っている欄を打ち直すとき、
 * 先に消す操作が要らないようにするため(ジムで毎セットやるには手数が多すぎる)。
 */

/** 入力欄を触ったら中身を全選択する(打ち直すときに消さなくて済むように) */
function selectAll(e: React.FocusEvent<HTMLInputElement>) {
  e.currentTarget.select();
}

type FieldSpec = {
  key: keyof Pick<
    SetInput,
    "weight_kg" | "reps" | "duration_min" | "distance_km"
  >;
  /** 読み上げ用の名前 */
  label: string;
  /** 欄のうしろに出す単位 */
  unit: string;
  placeholder: string;
  step?: string;
  mode: "decimal" | "numeric";
};

const FIELD_SPECS: Record<SetField, FieldSpec> = {
  weight: {
    key: "weight_kg",
    label: "重量(kg)",
    unit: "kg ×",
    placeholder: "60",
    step: "0.5",
    mode: "decimal",
  },
  reps: {
    key: "reps",
    label: "回数",
    unit: "回",
    placeholder: "10",
    mode: "numeric",
  },
  duration: {
    key: "duration_min",
    label: "時間(分)",
    unit: "分",
    placeholder: "30",
    step: "0.5",
    mode: "decimal",
  },
  distance: {
    key: "distance_km",
    label: "距離(km)",
    unit: "km",
    placeholder: "5",
    step: "0.1",
    mode: "decimal",
  },
};

/** 補助つきの種目では、重量の欄は「補助」という名前にする */
function specFor(measurement: Measurement, field: SetField): FieldSpec {
  const spec = FIELD_SPECS[field];
  if (measurement === "assist" && field === "weight") {
    return {
      ...spec,
      label: "補助の重さ(kg)",
      unit: "kg補助 ×",
      placeholder: "30",
    };
  }
  return spec;
}

export default function SetInputList({
  measurement,
  sets,
  onChange,
  idPrefix,
  onCommit,
}: {
  measurement: Measurement;
  sets: SetInput[];
  onChange: (sets: SetInput[]) => void;
  /** ページ内で input の id が衝突しないようにするための接頭辞 */
  idPrefix: string;
  /**
   * 入力欄から指を離したときに呼ぶ(自動保存する側で使う)。
   * 打っている途中ではなく、打ち終わった時点で確実に保存させたいため。
   */
  onCommit?: () => void;
}) {
  const update = (index: number, patch: Partial<SetInput>) => {
    onChange(sets.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  };

  const remove = (index: number) => {
    onChange(sets.filter((_, i) => i !== index));
    onCommit?.();
  };

  const fields: SetField[] = (
    ["weight", "distance", "duration", "reps"] as SetField[]
  ).filter((f) => usesField(measurement, f));

  // 時間・距離の種目は「セット」という数え方をしないので、見出しを変える
  const countsSets = measurementCountsSets(measurement);
  const summary = metricsFor(measurement, sets)
    .map((m) => `${m.label} ${m.text}`)
    .join(" · ");

  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <span className="text-xs font-semibold text-gray-500">
          {countsSets ? `セット(${sets.length})` : `記録(${sets.length})`}
        </span>
        {summary && (
          <span className="truncate text-xs text-gray-500">{summary}</span>
        )}
      </div>

      {sets.length === 0 ? (
        <p className="mb-2 rounded-lg bg-gray-50 py-3 text-center text-xs text-gray-500">
          {countsSets
            ? "セットがありません。下のボタンから追加してください。"
            : "記録がありません。下のボタンから追加してください。"}
        </p>
      ) : (
        <ul className="mb-2 space-y-1.5">
          {sets.map((set, index) => (
            <li key={index} className="flex items-center gap-1.5">
              <span className="w-9 shrink-0 text-xs tabular-nums text-gray-500">
                {index + 1}
                {countsSets ? "set" : "本目"}
              </span>

              {fields.map((field) => {
                const spec = specFor(measurement, field);
                const id = `${idPrefix}-${field}-${index}`;
                return (
                  <div
                    key={field}
                    className="flex min-w-0 flex-1 items-center gap-1"
                  >
                    <label htmlFor={id} className="sr-only">
                      {index + 1}
                      {countsSets ? "セット目" : "本目"}の{spec.label}
                    </label>
                    <input
                      id={id}
                      type="number"
                      inputMode={spec.mode}
                      step={spec.step}
                      min="0"
                      placeholder={spec.placeholder}
                      value={set[spec.key]}
                      onChange={(e) =>
                        update(index, { [spec.key]: e.target.value })
                      }
                      onFocus={selectAll}
                      onBlur={() => onCommit?.()}
                      className="w-0 min-w-0 flex-1 rounded-lg border border-gray-300 px-1 py-2 text-center"
                    />
                    <span
                      aria-hidden
                      className="shrink-0 text-xs text-gray-400"
                    >
                      {spec.unit}
                    </span>
                  </div>
                );
              })}

              <button
                type="button"
                onClick={() => remove(index)}
                aria-label={`${index + 1}${countsSets ? "セット目" : "本目"}を削除`}
                className="shrink-0 rounded-lg px-2 py-2 text-sm text-red-500 active:bg-red-50"
              >
                <X aria-hidden size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}

      <button
        type="button"
        onClick={() => {
          onChange([...sets, nextInput(measurement, sets)]);
          onCommit?.();
        }}
        className="w-full rounded-lg border border-dashed border-gray-300 py-2 text-sm font-semibold text-gray-600 active:bg-gray-100"
      >
        <span className="inline-flex items-center justify-center gap-1">
          <Plus aria-hidden size={16} />
          {countsSets ? "セットを追加" : "記録を追加"}
        </span>
      </button>
    </div>
  );
}
