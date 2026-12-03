"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { usesField, type Measurement, type SetField } from "@/lib/measurement";
import type { SetInput } from "@/lib/types";

/**
 * 種目カードの中から「もう 1 本」をその場で足す欄。
 *
 * これまで 2 セット目以降を入れるには
 * 「編集 → セットを追加 → 入っている数字を消して打ち直す → 保存」の 4 手が必要だった。
 * セットをこなすたびにこれをやるのは現実的ではないので、
 * カードの中に入力欄と「記録」ボタンだけの行を置いている。
 *
 * - 出す欄は種目の記録のしかたで変わる(重量 × 回数 / 補助 × 回数 / 時間 / 距離 + 時間)
 * - 初期値は直前のセット(同じ重量で続けることが多いため)
 * - 数値の欄は触ると全選択されるので、打ち直すときも消す操作が要らない
 * - 「記録」を押した時点で保存される
 * - 記録済みのセットと見間違えないよう、破線の枠と「次の…」の見出しを付ける
 */

type FieldSpec = {
  key: keyof Pick<
    SetInput,
    "weight_kg" | "reps" | "duration_min" | "distance_km"
  >;
  label: string;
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

export default function QuickSetAdd({
  measurement,
  idPrefix,
  exerciseName,
  setNumber,
  defaults,
  onAdd,
  disabled = false,
}: {
  measurement: Measurement;
  /** ページ内で input の id が衝突しないようにするための接頭辞 */
  idPrefix: string;
  exerciseName: string;
  /** これから足すのが何本目か */
  setNumber: number;
  /** 初期値(直前のセットの内容) */
  defaults: Omit<SetInput, "id">;
  onAdd: (values: Omit<SetInput, "id">) => void;
  disabled?: boolean;
}) {
  const [values, setValues] = useState<Omit<SetInput, "id">>(defaults);

  const submit = () => {
    if (disabled) return;
    onAdd(values);
  };

  /** Enter でも記録できるようにする(スマホのキーボードの「完了」でも動く) */
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    }
  };

  const selectAll = (e: React.FocusEvent<HTMLInputElement>) =>
    e.currentTarget.select();

  const fields: SetField[] = (
    ["weight", "distance", "duration", "reps"] as SetField[]
  ).filter((f) => usesField(measurement, f));

  const countsSets = measurement !== "time" && measurement !== "cardio";
  const unitWord = countsSets ? `${setNumber}set目` : `${setNumber}本目`;

  return (
    /*
      「記録済みのセット」と見間違えないようにしている。

      以前は塗りつぶしの箱に「4set 105kg × 10回」と並べていたが、
      これは上の記録一覧とまったく同じ書式なので、
      まだやっていない 4 セット目が入っているように見えてしまった。

      そこで、
        - 枠を破線にする(これから埋める欄だと分かる形)
        - 「次の…」と言葉でも書く
        - 記録一覧と同じ並びを、数値の横から外す
      の 3 つで区別している。色だけに意味を持たせていない。
    */
    <div className="mt-2 rounded-lg border-2 border-dashed border-blue-300 bg-blue-50/60 p-2">
      <p className="mb-1.5 text-[11px] font-semibold text-blue-700">
        次の{countsSets ? "セット" : "記録"}({unitWord})
      </p>

      {/*
        狭い画面だと数値が切れて読めなくなるので、
        入力欄のかたまりには下限の幅を持たせ、
        入りきらないときは「記録」だけを次の行に送る。
      */}
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="flex min-w-[9rem] flex-1 items-center gap-1">
          {fields.map((field) => {
            const spec = specFor(measurement, field);
            const id = `${idPrefix}-quick-${field}`;
            return (
              <div
                key={field}
                className="flex min-w-0 flex-1 items-center gap-1"
              >
                <label htmlFor={id} className="sr-only">
                  {exerciseName} {unitWord}の{spec.label}
                </label>
                <input
                  id={id}
                  type="number"
                  inputMode={spec.mode}
                  step={spec.step}
                  min="0"
                  placeholder={spec.placeholder}
                  value={values[spec.key]}
                  onChange={(e) =>
                    setValues({ ...values, [spec.key]: e.target.value })
                  }
                  onFocus={selectAll}
                  onKeyDown={onKeyDown}
                  className="w-0 min-w-0 flex-1 rounded-lg border border-blue-200 bg-white px-1 py-2 text-center"
                />
                <span aria-hidden className="shrink-0 text-xs text-gray-500">
                  {spec.unit}
                </span>
              </div>
            );
          })}
        </div>

        <button
          type="button"
          onClick={submit}
          disabled={disabled}
          aria-label={`${exerciseName}に${unitWord}を記録`}
          className="ml-auto flex shrink-0 items-center gap-0.5 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white active:opacity-80 disabled:opacity-40"
        >
          <Plus aria-hidden size={14} />
          記録
        </button>
      </div>
    </div>
  );
}
