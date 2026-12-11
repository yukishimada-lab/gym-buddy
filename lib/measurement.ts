/**
 * 種目ごとの「記録のしかた」。
 *
 * すべての種目を「重量 × 回数」で記録していたが、それでは足りない種目がある。
 *
 * - 有酸素(ランニングなど)は「何km を何分」であって、重量も回数も無い
 * - チンニングのアシストマシンは「何kg の補助を使って何回」であり、
 *   補助の重さは**軽いほど強い**。普通の重量と同じに扱うと、
 *   補助を増やした(= 弱くなった)ときに「伸びた」と表示されてしまう
 *
 * そこで種目ごとに記録のしかたを持たせ、入力欄・表示・伸びの判定を
 * すべてここの定義から決める。
 */

import type { SetInput, WorkoutSet } from "./types";

export const MEASUREMENTS = [
  "weight",
  "assist",
  "reps",
  "time",
  "cardio",
] as const;

export type Measurement = (typeof MEASUREMENTS)[number];

/** 既定の記録のしかた(これまでどおり 重量 × 回数) */
export const DEFAULT_MEASUREMENT: Measurement = "weight";

/** セットが持ちうる数値の種類 */
export type SetField = "weight" | "reps" | "duration" | "distance";

type MeasurementSpec = {
  /** 種目を登録するときに選ぶ名前 */
  label: string;
  /** その下に出す一言 */
  hint: string;
  /** 入力する欄(この順に並べる) */
  fields: SetField[];
};

const SPECS: Record<Measurement, MeasurementSpec> = {
  weight: {
    label: "重量 × 回数",
    hint: "ベンチプレス 80kg × 10回",
    fields: ["weight", "reps"],
  },
  assist: {
    label: "補助 × 回数",
    hint: "チンニング 補助30kg × 10回(アシストマシン)",
    fields: ["weight", "reps"],
  },
  reps: {
    label: "回数のみ",
    hint: "腕立て 20回(自重)",
    fields: ["reps"],
  },
  time: {
    label: "時間",
    hint: "プランク 3分",
    fields: ["duration"],
  },
  cardio: {
    label: "距離 + 時間",
    hint: "ランニング 5km / 30分",
    fields: ["distance", "duration"],
  },
};

export function measurementSpec(m: Measurement): MeasurementSpec {
  return SPECS[m];
}

/** 保存されている文字列を Measurement に直す(未設定・不明な値は既定に寄せる) */
export function normalizeMeasurement(
  value: string | null | undefined,
): Measurement {
  return MEASUREMENTS.includes(value as Measurement)
    ? (value as Measurement)
    : DEFAULT_MEASUREMENT;
}

/**
 * 部位から記録のしかたの初期値を決める。
 * 有酸素の種目をわざわざ選び直さなくて済むようにするためだけのもので、
 * あとから自由に変えられる。
 */
export function defaultMeasurementFor(
  muscleGroup: string | null | undefined,
): Measurement {
  return muscleGroup === "有酸素" ? "cardio" : DEFAULT_MEASUREMENT;
}

/** その記録のしかたが、その欄を使うか */
/**
 * 「セット」という数え方をする種目かどうか。
 *
 * 時間・有酸素は 3 セットではなく「1 本」と数えるので、
 * セット数の欄も「○set」という表示も出さない。
 * 記録画面・ルーティン画面の両方がこの判断を使う。
 */
export function countsSets(m: Measurement): boolean {
  return m !== "time" && m !== "cardio";
}

export function usesField(m: Measurement, field: SetField): boolean {
  return SPECS[m].fields.includes(field);
}

// ------------------------------------------------------------
// 入力(文字列)と保存値(数値)の変換
//
// 時間は「分」で入力して「秒」で保存する。距離は「km」で入力して「m」で保存する。
// 小数で入力されても丸めずに済むよう、保存側を細かい単位にしている。
// ------------------------------------------------------------

export function minutesToSeconds(minutes: string | number): number {
  const n = Number(minutes) || 0;
  return Math.max(0, Math.round(n * 60));
}

export function secondsToMinutes(seconds: number | null | undefined): string {
  const n = Number(seconds) || 0;
  if (n === 0) return "";
  // 「3」「3.5」のように、割り切れるときは小数点を出さない
  return String(Math.round((n / 60) * 100) / 100);
}

export function kmToMeters(km: string | number): number {
  const n = Number(km) || 0;
  return Math.max(0, Math.round(n * 1000));
}

export function metersToKm(meters: number | null | undefined): string {
  const n = Number(meters) || 0;
  if (n === 0) return "";
  return String(Math.round((n / 1000) * 1000) / 1000);
}

// ------------------------------------------------------------
// 表示
// ------------------------------------------------------------

function trimNumber(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** 秒を「30分」「1時間5分」のように読める形にする */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  if (total === 0) return "0分";
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(`${h}時間`);
  if (m > 0) parts.push(`${m}分`);
  // 時間単位の記録で秒まで出すと細かすぎるので、1 分未満のときだけ秒を出す
  if (h === 0 && m === 0 && s > 0) parts.push(`${s}秒`);
  return parts.join("");
}

export function formatDistance(meters: number): string {
  const km = (Number(meters) || 0) / 1000;
  return `${trimNumber(km)}km`;
}

/** セット 1 つを「80kg × 10回」「補助30kg × 10回」「5km / 30分」のように書く */
export function formatSet(m: Measurement, set: SetValues): string {
  const weight = Number(set.weight_kg) || 0;
  const reps = Number(set.reps) || 0;
  const duration = Number(set.duration_sec) || 0;
  const distance = Number(set.distance_m) || 0;

  switch (m) {
    case "assist":
      return weight > 0
        ? `補助${trimNumber(weight)}kg × ${reps}回`
        : `補助なし × ${reps}回`;
    case "reps":
      return `${reps}回`;
    case "time":
      return formatDuration(duration);
    case "cardio": {
      const parts: string[] = [];
      if (distance > 0) parts.push(formatDistance(distance));
      if (duration > 0) parts.push(formatDuration(duration));
      return parts.length > 0 ? parts.join(" / ") : "記録なし";
    }
    case "weight":
    default:
      return weight > 0
        ? `${trimNumber(weight)}kg × ${reps}回`
        : `${reps}回(重量なし)`;
  }
}

// ------------------------------------------------------------
// 集計と「伸びたか」の判定
// ------------------------------------------------------------

/** 集計に必要なセットの値(DB の行でも入力中の文字列でも受けられる) */
export type SetValues = {
  weight_kg?: number | string | null;
  reps?: number | string | null;
  duration_sec?: number | string | null;
  distance_m?: number | string | null;
};

export type Metric = {
  /** 画面に出す名前(「最大」「補助」「距離」など) */
  label: string;
  /** 数値(比較に使う) */
  value: number;
  /** 表示用の文字列 */
  text: string;
  /**
   * 値が大きいほど良いか。
   * 補助の重さだけは「軽いほど強い」ので false になる。
   */
  higherIsBetter: boolean;
  /** 差を表示するときの単位(「+2.5kg」の kg) */
  unit: string;
};

const num = (v: number | string | null | undefined) => Number(v) || 0;

function sum(sets: SetValues[], pick: (s: SetValues) => number): number {
  return sets.reduce((total, s) => total + pick(s), 0);
}

/**
 * その記録のしかたで「何を見れば伸びたと分かるか」を返す。
 *
 * 補助つきの種目は、いちばん軽い補助でできたことが強さなので、
 * 最大重量ではなく最小の補助を見る(higherIsBetter が false)。
 * 補助の総量(kg × 回)は多いほど弱いことになり、意味を持たないので出さない。
 */
export function metricsFor(m: Measurement, sets: SetValues[]): Metric[] {
  if (sets.length === 0) return [];

  switch (m) {
    case "assist": {
      const assists = sets.map((s) => num(s.weight_kg));
      const lightest = Math.min(...assists);
      const reps = sum(sets, (s) => num(s.reps));
      return [
        {
          label: "最小の補助",
          value: lightest,
          text: lightest > 0 ? `${trimNumber(lightest)}kg` : "補助なし",
          higherIsBetter: false,
          unit: "kg",
        },
        {
          label: "回数",
          value: reps,
          text: `${reps}回`,
          higherIsBetter: true,
          unit: "回",
        },
      ];
    }
    case "reps": {
      const reps = sum(sets, (s) => num(s.reps));
      return [
        {
          label: "回数",
          value: reps,
          text: `${reps}回`,
          higherIsBetter: true,
          unit: "回",
        },
      ];
    }
    case "time": {
      const duration = sum(sets, (s) => num(s.duration_sec));
      return [
        {
          label: "時間",
          value: duration,
          text: formatDuration(duration),
          higherIsBetter: true,
          unit: "秒",
        },
      ];
    }
    case "cardio": {
      const distance = sum(sets, (s) => num(s.distance_m));
      const duration = sum(sets, (s) => num(s.duration_sec));
      const metrics: Metric[] = [];
      if (distance > 0) {
        metrics.push({
          label: "距離",
          value: distance,
          text: formatDistance(distance),
          higherIsBetter: true,
          unit: "m",
        });
      }
      if (duration > 0) {
        metrics.push({
          label: "時間",
          value: duration,
          text: formatDuration(duration),
          higherIsBetter: true,
          unit: "秒",
        });
      }
      return metrics;
    }
    case "weight":
    default: {
      const weights = sets.map((s) => num(s.weight_kg));
      const heaviest = Math.max(...weights);
      const volume = sum(sets, (s) => num(s.weight_kg) * num(s.reps));
      // 自重だけの種目は、重量もボリュームも 0 のままなので回数で見る
      if (heaviest === 0) {
        const reps = sum(sets, (s) => num(s.reps));
        return [
          {
            label: "回数",
            value: reps,
            text: `${reps}回`,
            higherIsBetter: true,
            unit: "回",
          },
        ];
      }
      return [
        {
          label: "最大",
          value: heaviest,
          text: `${trimNumber(heaviest)}kg`,
          higherIsBetter: true,
          unit: "kg",
        },
        {
          label: "量",
          value: volume,
          text: `${Math.round(volume).toLocaleString("ja-JP")}kg`,
          higherIsBetter: true,
          unit: "kg",
        },
      ];
    }
  }
}

/** 記録 1 件を 1 行にまとめる(「3セット · 最大80kg · 量1,920kg」) */
export function summaryLineFor(m: Measurement, sets: SetValues[]): string {
  if (sets.length === 0) return "記録なし";
  const head = m === "cardio" || m === "time" ? "" : `${sets.length}セット · `;
  const body = metricsFor(m, sets)
    .map((metric) => `${metric.label} ${metric.text}`)
    .join(" · ");
  return `${head}${body}`;
}

// ------------------------------------------------------------
// 入力の変換
// ------------------------------------------------------------

/** DB の行を入力フォーム用の文字列にする */
export function toInput(set: WorkoutSet): SetInput {
  return {
    id: set.id,
    weight_kg: num(set.weight_kg) > 0 ? String(num(set.weight_kg)) : "",
    reps: num(set.reps) > 0 ? String(num(set.reps)) : "",
    duration_min: secondsToMinutes(set.duration_sec),
    distance_km: metersToKm(set.distance_m),
  };
}

/** 入力フォームの文字列を保存できる形にする */
export function toRow(set: SetInput, index: number) {
  return {
    set_number: index + 1,
    weight_kg: Number(set.weight_kg) || 0,
    reps: Number(set.reps) || 0,
    duration_sec: minutesToSeconds(set.duration_min),
    distance_m: kmToMeters(set.distance_km),
  };
}

/** 空のセット(記録のしかたに合わせて、よく使う初期値を入れる) */
export function emptyInput(m: Measurement): SetInput {
  return {
    id: null,
    weight_kg: "",
    reps: m === "time" || m === "cardio" ? "" : "10",
    duration_min: "",
    distance_km: "",
  };
}

/** 直前のセットを引き継いだ新しいセット */
export function nextInput(m: Measurement, sets: SetInput[]): SetInput {
  const last = sets[sets.length - 1];
  if (!last) return emptyInput(m);
  return { ...last, id: null };
}

/** 2 つのセットの中身が同じか(予定と実績の突き合わせに使う) */
export function sameValues(a: SetValues, b: SetValues): boolean {
  return (
    num(a.weight_kg) === num(b.weight_kg) &&
    num(a.reps) === num(b.reps) &&
    num(a.duration_sec) === num(b.duration_sec) &&
    num(a.distance_m) === num(b.distance_m)
  );
}

// ------------------------------------------------------------
// 前回との比較
// ------------------------------------------------------------

export type MetricDirection = "up" | "down" | "same";

export type MetricChange = {
  metric: Metric;
  /** 数値が増えたか減ったか(良し悪しとは別) */
  direction: MetricDirection;
  /** 増減の絶対値 */
  delta: number;
  /**
   * 良くなったか。
   * 補助の重さは「減った = 良くなった」なので、direction とは逆になる。
   * 変化なしのときは null。
   */
  improved: boolean | null;
};

/** 差の大きさを、その指標の単位で読める形にする */
export function formatDelta(metric: Metric, delta: number): string {
  const v = Math.abs(delta);
  switch (metric.unit) {
    case "秒":
      return formatDuration(v);
    case "m":
      return formatDistance(v);
    case "回":
      return `${Math.round(v)}回`;
    case "kg":
    default:
      return `${trimNumber(v)}kg`;
  }
}

/**
 * 前回の記録と比べる。
 *
 * 指標ごとに「増えたか」と「良くなったか」を別々に返すのが肝。
 * 補助の重さは減ったほうが良いので、この 2 つが食い違う。
 */
export function compareMetrics(
  m: Measurement,
  current: SetValues[],
  previous: SetValues[] | null,
): MetricChange[] {
  const now = metricsFor(m, current);
  if (!previous || previous.length === 0) {
    return now.map((metric) => ({
      metric,
      direction: "same" as const,
      delta: 0,
      improved: null,
    }));
  }
  const before = metricsFor(m, previous);

  return now.map((metric) => {
    const old = before.find((b) => b.label === metric.label);
    if (!old) {
      return { metric, direction: "same" as const, delta: 0, improved: null };
    }
    const delta = metric.value - old.value;
    const direction: MetricDirection =
      delta > 0 ? "up" : delta < 0 ? "down" : "same";
    const improved =
      direction === "same"
        ? null
        : metric.higherIsBetter
          ? direction === "up"
          : direction === "down";
    return { metric, direction, delta: Math.abs(delta), improved };
  });
}

/** セットを 1 行に並べる(「80kg × 10回 / 80kg × 8回」) */
export function formatSetsFor(m: Measurement, sets: SetValues[]): string {
  if (sets.length === 0) return "記録なし";
  return sets.map((s) => formatSet(m, s)).join(" / ");
}
