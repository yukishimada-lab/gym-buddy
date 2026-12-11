/**
 * ルーティンに入れた種目の「目標値」を、記録のしかたに合わせて扱う。
 *
 * Phase 16 で種目ごとに記録のしかた(重量 / 補助 / 回数 / 時間 / 距離+時間)
 * を選べるようにしたが、ルーティンだけが重量・回数・セットのまま残っていた。
 * そのため早歩き(距離+時間)が「10回 × 1set」と出たり、
 * ワイドチンニング(補助 × 回数)の目標が「重量(kg)」として聞かれていた。
 *
 * 記録画面と同じ判断(lib/measurement.ts)をルーティンでも使うために、
 * 画面から切り離した形でここに置いている。
 */

import {
  countsSets,
  kmToMeters,
  metersToKm,
  minutesToSeconds,
  secondsToMinutes,
  formatSet,
  usesField,
  type Measurement,
  type SetField,
} from "./measurement";
import type { RoutineItem } from "./types";

/** 入力中は文字列で持つ(打ちかけの状態を壊さないため) */
export type RoutineItemForm = {
  /** kg。補助つきの種目では「補助の重さ」 */
  weight: string;
  reps: string;
  sets: string;
  /** 分 */
  minutes: string;
  km: string;
};

/** ルーティンの行として DB に入れる形 */
export type RoutineItemValues = {
  default_weight_kg: number | null;
  default_reps: number;
  default_sets: number;
  default_duration_sec: number;
  default_distance_m: number;
};

type FieldKey = keyof RoutineItemForm;

export type FieldSpec = {
  key: FieldKey;
  label: string;
  placeholder: string;
  step?: string;
  mode: "decimal" | "numeric";
};

const BASE: Record<FieldKey, FieldSpec> = {
  weight: {
    key: "weight",
    label: "重量(kg)",
    placeholder: "任意",
    step: "0.5",
    mode: "decimal",
  },
  reps: { key: "reps", label: "回数", placeholder: "10", mode: "numeric" },
  sets: { key: "sets", label: "セット", placeholder: "3", mode: "numeric" },
  minutes: {
    key: "minutes",
    label: "時間(分)",
    placeholder: "30",
    step: "0.5",
    mode: "decimal",
  },
  km: {
    key: "km",
    label: "距離(km)",
    placeholder: "任意",
    step: "0.1",
    mode: "decimal",
  },
};

/** SetField(記録画面の呼び方)を、この画面の欄に対応づける */
const FIELD_OF: Record<SetField, FieldKey> = {
  weight: "weight",
  reps: "reps",
  duration: "minutes",
  distance: "km",
};

/**
 * その記録のしかたで出す欄。
 * セットは「セット」と数える種目にだけ出す(時間・有酸素は 1 本なので出さない)。
 */
export function formFields(m: Measurement): FieldSpec[] {
  const order: SetField[] = ["weight", "distance", "duration", "reps"];
  const fields = order
    .filter((field) => usesField(m, field))
    .map((field) => {
      const spec = BASE[FIELD_OF[field]];
      // 補助つきの種目では、重量の欄は「補助」という名前にする
      if (m === "assist" && field === "weight") {
        return { ...spec, label: "補助(kg)", placeholder: "30" };
      }
      return spec;
    });

  return countsSets(m) ? [...fields, BASE.sets] : fields;
}

/** 種目を選んだ直後の初期値 */
export function emptyItemForm(m: Measurement): RoutineItemForm {
  return {
    weight: "",
    reps: usesField(m, "reps") ? "10" : "",
    sets: countsSets(m) ? "3" : "1",
    minutes: m === "time" ? "3" : usesField(m, "duration") ? "30" : "",
    km: "",
  };
}

/** 登録済みの行を編集フォームに移す */
export function toItemForm(
  m: Measurement,
  item: Pick<
    RoutineItem,
    | "default_weight_kg"
    | "default_reps"
    | "default_sets"
    | "default_duration_sec"
    | "default_distance_m"
  >,
): RoutineItemForm {
  const seconds = Number(item.default_duration_sec) || 0;
  const meters = Number(item.default_distance_m) || 0;
  return {
    weight:
      item.default_weight_kg != null ? String(Number(item.default_weight_kg)) : "",
    reps: String(item.default_reps ?? 0),
    sets: String(Math.max(Number(item.default_sets) || 0, 0)),
    minutes: seconds > 0 ? secondsToMinutes(seconds) : "",
    km: meters > 0 ? metersToKm(meters) : "",
  };
}

/**
 * フォームを DB に入れる形にする。
 *
 * その記録のしかたで使わない欄は、打ちかけの値が残っていても捨てる。
 * 種目を選び直したときに、前の種目の数字が紛れ込まないようにするため。
 */
export function toItemValues(
  m: Measurement,
  form: RoutineItemForm,
): RoutineItemValues {
  const weight = Number(form.weight);
  return {
    default_weight_kg:
      usesField(m, "weight") && form.weight.trim() !== "" && Number.isFinite(weight)
        ? Math.max(weight, 0)
        : null,
    default_reps: usesField(m, "reps") ? Math.max(Number(form.reps) || 0, 0) : 0,
    // 時間・有酸素は 1 本と数えるので、セット数は常に 1
    default_sets: countsSets(m) ? Math.max(Number(form.sets) || 0, 0) : 1,
    default_duration_sec: usesField(m, "duration")
      ? minutesToSeconds(form.minutes)
      : 0,
    default_distance_m: usesField(m, "distance") ? kmToMeters(form.km) : 0,
  };
}

/** 一覧に出す一行(「補助30kg × 8回 × 2set」「5km / 30分」) */
export function formatRoutineItem(
  m: Measurement,
  item: Pick<
    RoutineItem,
    | "default_weight_kg"
    | "default_reps"
    | "default_sets"
    | "default_duration_sec"
    | "default_distance_m"
  >,
): string {
  const body = formatSet(m, {
    weight_kg: item.default_weight_kg,
    reps: item.default_reps,
    duration_sec: item.default_duration_sec,
    distance_m: item.default_distance_m,
  });
  if (!countsSets(m)) return body;
  const sets = Math.max(Number(item.default_sets) || 0, 0);
  return sets > 0 ? `${body} × ${sets}set` : body;
}

/**
 * ルーティンを展開するときに、何セットぶん作るか。
 * 時間・有酸素は 1 本だけにする(古い行が 3set のまま残っていても 1 本にする)。
 */
export function expandedSetCount(
  m: Measurement,
  item: Pick<RoutineItem, "default_sets">,
): number {
  if (!countsSets(m)) return 1;
  return Math.max(Number(item.default_sets) || 0, 1);
}

/**
 * ルーティンに目標値が入っているか。
 *
 * 入っていなければ、展開するときに「前回の記録」を初期値にする。
 * 重量 / 補助の種目は重量が入っているかで判断し、
 * 時間・有酸素は時間か距離が入っているかで判断する。
 */
export function hasTargetValues(
  m: Measurement,
  item: Pick<
    RoutineItem,
    "default_weight_kg" | "default_duration_sec" | "default_distance_m"
  >,
): boolean {
  if (usesField(m, "duration") || usesField(m, "distance")) {
    return (
      (Number(item.default_duration_sec) || 0) > 0 ||
      (Number(item.default_distance_m) || 0) > 0
    );
  }
  return item.default_weight_kg != null;
}

/** 展開するときに作るセット 1 つぶんの値 */
export function expandedSetValues(
  m: Measurement,
  item: Pick<
    RoutineItem,
    | "default_weight_kg"
    | "default_reps"
    | "default_duration_sec"
    | "default_distance_m"
  >,
) {
  return {
    weight_kg: usesField(m, "weight") ? Number(item.default_weight_kg) || 0 : 0,
    reps: usesField(m, "reps") ? Number(item.default_reps) || 0 : 0,
    duration_sec: usesField(m, "duration")
      ? Number(item.default_duration_sec) || 0
      : 0,
    distance_m: usesField(m, "distance")
      ? Number(item.default_distance_m) || 0
      : 0,
  };
}
