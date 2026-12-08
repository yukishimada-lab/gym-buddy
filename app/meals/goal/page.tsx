"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ChevronLeft, Target } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import type { NutritionGoalRow } from "@/lib/types";

/**
 * 1 日の栄養目標を決める画面。
 *
 * ■ 全部埋めなくていい
 *   「カロリーとたんぱく質だけ決める」は普通にあるので、
 *   空の項目は目標なしとして扱い、食事記録の画面にも出さない。
 *
 * ■ 目安を出す
 *   いきなり数字を聞かれても困るので、よく使われる決め方を添える。
 *   押し付けないよう、ボタンではなく説明として置く。
 */

/** 画面の入力は文字列で持つ(打ちかけの状態を壊さないため) */
type Form = {
  calories: string;
  protein: string;
  fat: string;
  carbs: string;
  memo: string;
};

const EMPTY: Form = {
  calories: "",
  protein: "",
  fat: "",
  carbs: "",
  memo: "",
};

const FIELDS: {
  key: keyof Form;
  label: string;
  unit: string;
  placeholder: string;
  hint: string;
  max: number;
}[] = [
  {
    key: "calories",
    label: "カロリー",
    unit: "kcal",
    placeholder: "2200",
    hint: "増量なら消費より多め、減量なら少なめ",
    max: 20000,
  },
  {
    key: "protein",
    label: "タンパク質",
    unit: "g",
    placeholder: "150",
    hint: "体重1kgあたり1.6〜2.2gが目安",
    max: 2000,
  },
  {
    key: "fat",
    label: "脂質",
    unit: "g",
    placeholder: "60",
    hint: "総カロリーの20〜30%が目安",
    max: 2000,
  },
  {
    key: "carbs",
    label: "炭水化物",
    unit: "g",
    placeholder: "250",
    hint: "残りのカロリーを充てることが多い",
    max: 2000,
  },
];

/** 入力欄を触ったら中身を全選択する(打ち直すときに消さなくて済むように) */
function selectAll(e: React.FocusEvent<HTMLInputElement>) {
  e.currentTarget.select();
}

/** 文字列を数値にする。空や 0 以下は「決めていない」扱い */
function toTarget(value: string, max: number): number | null {
  const n = Number(value);
  if (!value.trim() || !Number.isFinite(n) || n <= 0) return null;
  return Math.min(Math.round(n * 10) / 10, max);
}

function toForm(row: NutritionGoalRow | null): Form {
  if (!row) return EMPTY;
  const text = (value: number | null) => (value == null ? "" : String(value));
  return {
    calories: text(row.target_calories),
    protein: text(row.target_protein_g),
    fat: text(row.target_fat_g),
    carbs: text(row.target_carbs_g),
    memo: row.memo ?? "",
  };
}

/** メモの長さの上限(長すぎる URL や画面崩れを防ぐ) */
const MEMO_MAX = 800;

/**
 * アドレスに ?calories=2000&protein=172.5&... が付いていたら、それを初期値にする。
 *
 * 目標の数字を人から渡されたとき、4 つ手で打ち直すのは面倒なので、
 * リンクから開いて「保存する」を押すだけで済むようにしてある。
 * 開いた時点では**保存されない**(中身を見てから保存を押す)。
 */
function fromParams(params: URLSearchParams): Form | null {
  const keys = ["calories", "protein", "fat", "carbs", "memo"] as const;
  if (!keys.some((key) => params.get(key))) return null;

  const number = (key: string) => {
    const raw = params.get(key);
    if (!raw) return "";
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? String(n) : "";
  };

  return {
    calories: number("calories"),
    protein: number("protein"),
    fat: number("fat"),
    carbs: number("carbs"),
    memo: (params.get("memo") ?? "").slice(0, MEMO_MAX),
  };
}

function NutritionGoalPage() {
  const searchParams = useSearchParams();
  /* リンクで渡された初期値。読み取りは 1 回だけでよいので遅延初期値で持つ */
  const [prefill] = useState(() => fromParams(searchParams));

  const [form, setForm] = useState<Form>(prefill ?? EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    const supabase = createClient();
    const { data, error: loadError } = await supabase
      .from("nutrition_goals")
      .select("*")
      .maybeSingle();
    if (loadError) {
      setError(`読み込みに失敗しました: ${loadError.message}`);
    } else if (!prefill) {
      // リンクで数字が渡されているときは、保存済みの値で上書きしない
      setForm(toForm((data as NutritionGoalRow) ?? null));
    }
    setLoading(false);
  }, [prefill]);

  useEffect(() => {
    (async () => {
      await load();
    })();
  }, [load]);

  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("ログイン状態を確認できませんでした。");

      // 1 ユーザー 1 件なので、あれば書き換え・無ければ作る
      const { error: saveError } = await supabase
        .from("nutrition_goals")
        .upsert(
          {
            user_id: user.id,
            target_calories: toTarget(form.calories, 20000),
            target_protein_g: toTarget(form.protein, 2000),
            target_fat_g: toTarget(form.fat, 2000),
            target_carbs_g: toTarget(form.carbs, 2000),
            memo: form.memo.trim() ? form.memo.trim().slice(0, MEMO_MAX) : null,
          },
          { onConflict: "user_id" },
        );
      if (saveError) throw new Error(saveError.message);
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存に失敗しました。");
    } finally {
      setSaving(false);
    }
  };

  const clearAll = () => {
    setForm(EMPTY);
    setSaved(false);
  };

  const decided = FIELDS.filter((f) => toTarget(form[f.key], f.max) !== null);

  return (
    <main className="p-4">
      <div className="mb-4 flex items-center gap-2">
        <Link
          href="/meals"
          aria-label="食事記録に戻る"
          className="rounded-lg p-1 active:bg-gray-100"
        >
          <ChevronLeft aria-hidden size={22} />
        </Link>
        <h1 className="flex items-center gap-2 text-xl font-bold">
          <Target aria-hidden size={20} strokeWidth={2} />
          1日の目標
        </h1>
      </div>

      {prefill ? (
        <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
          リンクの内容を入れてあります。
          <strong>まだ保存されていません。</strong>
          中身を確かめて「保存する」を押してください。
        </p>
      ) : (
        <p className="mb-4 rounded-xl bg-blue-50 p-3 text-xs leading-relaxed text-blue-900">
          決めた項目だけが食事記録の画面に出ます。
          <strong>全部埋める必要はありません。</strong>
          空にすればその項目は表示されなくなります。
        </p>
      )}

      {error && (
        <p className="mb-3 rounded-lg bg-red-50 p-2 text-xs text-red-700">
          {error}
        </p>
      )}

      {loading ? (
        <p className="py-6 text-center text-sm text-gray-400">読み込み中...</p>
      ) : (
        <>
          <ul className="mb-4 space-y-3">
            {FIELDS.map((field) => {
              const id = `goal-${field.key}`;
              return (
                <li key={field.key} className="rounded-xl bg-white p-3 shadow-sm">
                  <label
                    htmlFor={id}
                    className="mb-1 block text-xs font-semibold text-gray-600"
                  >
                    {field.label}
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id={id}
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="1"
                      placeholder={field.placeholder}
                      value={form[field.key]}
                      onChange={(e) => {
                        setForm({ ...form, [field.key]: e.target.value });
                        setSaved(false);
                      }}
                      onFocus={selectAll}
                      className="min-w-0 flex-1 rounded-lg border border-gray-300 px-2 py-2 text-right text-lg tabular-nums"
                    />
                    <span className="shrink-0 text-sm text-gray-500">
                      {field.unit}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-gray-400">{field.hint}</p>
                </li>
              );
            })}
          </ul>

          <div className="mb-4 rounded-xl bg-white p-3 shadow-sm">
            <label
              htmlFor="goal-memo"
              className="mb-1 block text-xs font-semibold text-gray-600"
            >
              目標メモ(任意)
            </label>
            <textarea
              id="goal-memo"
              rows={6}
              maxLength={MEMO_MAX}
              placeholder={
                "1食あたりの目安や、避けたい食べものなど\n例) Pは1食40〜45g+プロテイン1〜2杯"
              }
              value={form.memo}
              onChange={(e) => {
                setForm({ ...form, memo: e.target.value });
                setSaved(false);
              }}
              className="w-full rounded-lg border border-gray-300 px-2 py-2 text-sm leading-relaxed"
            />
            <p className="mt-1 text-xs text-gray-400">
              食事記録の「1日の目標との差」の下に、たたんだ形で出ます。
            </p>
          </div>

          <p className="mb-3 text-center text-xs text-gray-500">
            {decided.length === 0
              ? "まだ何も決めていません(食事記録には合計だけ出ます)"
              : `${decided.map((f) => f.label).join("・")} を目標にします`}
          </p>

          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="mb-2 w-full rounded-xl bg-blue-600 py-3 font-semibold text-white active:opacity-80 disabled:opacity-40"
          >
            {saving ? "保存中..." : saved ? "保存しました" : "保存する"}
          </button>

          <button
            type="button"
            onClick={clearAll}
            className="w-full rounded-lg py-2 text-xs font-semibold text-gray-500 active:bg-gray-100"
          >
            全部空にする(目標をやめる)
          </button>
        </>
      )}
    </main>
  );
}

export default function Page() {
  return (
    <Suspense>
      <NutritionGoalPage />
    </Suspense>
  );
}
