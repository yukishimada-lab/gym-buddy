"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { isMissingColumnError } from "@/lib/supabase/errors";
import HelpButton from "@/components/HelpButton";
import { ClipboardList, GripVertical, X } from "lucide-react";
import SortableList from "@/components/SortableList";
import type {
  Exercise,
  RoutineItemWithExercise,
  RoutineWithItems,
} from "@/lib/types";
import {
  normalizeMeasurement,
  measurementSpec,
  type Measurement,
} from "@/lib/measurement";
import {
  emptyItemForm,
  formFields,
  formatRoutineItem,
  toItemForm,
  toItemValues,
  type RoutineItemForm,
} from "@/lib/routineItem";

/** ルーティン内の種目を sort_order 昇順にそろえる */
function sortItems(items: RoutineItemWithExercise[]) {
  return [...items].sort(
    (a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id)
  );
}

/**
 * ルーティンの行に紐づく種目の「記録のしかた」。
 * 種目が消されている行は、これまでどおり「重量 × 回数」として扱う。
 */
function measurementOf(item: RoutineItemWithExercise): Measurement {
  return normalizeMeasurement(item.exercises?.measurement);
}

/** 入力欄をまとめて出す(出す欄は記録のしかたで変わる) */
function ItemFields({
  measurement,
  form,
  onChange,
  idPrefix,
}: {
  measurement: Measurement;
  form: RoutineItemForm;
  onChange: (form: RoutineItemForm) => void;
  idPrefix: string;
}) {
  const fields = formFields(measurement);
  return (
    <div
      className={`mb-2 grid gap-2 ${
        fields.length >= 3
          ? "grid-cols-3"
          : fields.length === 2
            ? "grid-cols-2"
            : "grid-cols-1"
      }`}
    >
      {fields.map((field) => {
        const id = `${idPrefix}-${field.key}`;
        return (
          <label key={field.key} htmlFor={id} className="text-xs text-gray-500">
            {field.label}
            <input
              id={id}
              type="number"
              inputMode={field.mode}
              step={field.step}
              min="0"
              placeholder={field.placeholder}
              value={form[field.key]}
              onChange={(e) => onChange({ ...form, [field.key]: e.target.value })}
              className="mt-1 w-full rounded-lg border border-gray-300 px-2 py-1.5"
            />
          </label>
        );
      })}
    </div>
  );
}

export default function RoutinesPage() {
  const [routines, setRoutines] = useState<RoutineWithItems[]>([]);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [newName, setNewName] = useState("");
  const [saving, setSaving] = useState(false);

  // 展開中のルーティン(種目追加フォームを表示)
  const [openId, setOpenId] = useState<string | null>(null);
  const [itemExerciseId, setItemExerciseId] = useState("");
  const [itemForm, setItemForm] = useState<RoutineItemForm>(() =>
    emptyItemForm("weight"),
  );

  // 登録済みの種目の数値を後から編集する
  const [editItemId, setEditItemId] = useState<string | null>(null);
  const [editMeasurement, setEditMeasurement] = useState<Measurement>("weight");
  const [editForm, setEditForm] = useState<RoutineItemForm>(() =>
    emptyItemForm("weight"),
  );

  const load = useCallback(async () => {
    const supabase = createClient();
    const [rtRes, exRes] = await Promise.all([
      supabase
        .from("routines")
        .select("*, routine_items(*, exercises(*))")
        .order("name"),
      supabase.from("exercises").select("*").order("muscle_group").order("name"),
    ]);
    if (rtRes.error) {
      setError(`ルーティンの取得に失敗しました: ${rtRes.error.message}`);
    } else {
      setRoutines(
        ((rtRes.data as RoutineWithItems[]) ?? []).map((r) => ({
          ...r,
          routine_items: sortItems(r.routine_items ?? []),
        }))
      );
      setError(null);
    }
    if (!exRes.error) setExercises(exRes.data ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    (async () => {
      await load();
    })();
  }, [load]);

  const addRoutine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setSaving(true);
    setError(null);
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      setSaving(false);
      return;
    }
    const { error: insError } = await supabase
      .from("routines")
      .insert({ user_id: user.id, name: newName.trim() });
    if (insError) {
      setError(`作成に失敗しました: ${insError.message}`);
    } else {
      setNewName("");
      await load();
    }
    setSaving(false);
  };

  const deleteRoutine = async (routine: RoutineWithItems) => {
    if (!confirm(`「${routine.name}」を削除しますか?`)) return;
    const supabase = createClient();
    const { error: delError } = await supabase
      .from("routines")
      .delete()
      .eq("id", routine.id);
    if (delError) {
      setError(`削除に失敗しました: ${delError.message}`);
    } else {
      await load();
    }
  };

  /**
   * 追加フォームで選んでいる種目の記録のしかた。
   * 種目を選び直したら、その種目に合った欄と初期値に入れ替える。
   */
  const selectedExercise = exercises.find((ex) => ex.id === itemExerciseId);
  const selectedMeasurement = normalizeMeasurement(selectedExercise?.measurement);

  const pickExercise = (exerciseId: string) => {
    setItemExerciseId(exerciseId);
    const next = exercises.find((ex) => ex.id === exerciseId);
    setItemForm(emptyItemForm(normalizeMeasurement(next?.measurement)));
  };

  const addItem = async (routine: RoutineWithItems) => {
    if (!itemExerciseId) return;
    setSaving(true);
    setError(null);
    const supabase = createClient();
    const maxOrder = routine.routine_items.reduce(
      (m, i) => Math.max(m, i.sort_order),
      0
    );
    const values = toItemValues(selectedMeasurement, itemForm);
    const base = {
      routine_id: routine.id,
      exercise_id: itemExerciseId,
      sort_order: maxOrder + 1,
    };

    let { error: insError } = await supabase
      .from("routine_items")
      .insert({ ...base, ...values });

    // 時間・距離の列がまだ本番に無い場合(マイグレーション待ち)は、
    // それらを付けずに入れ直す。追加そのものが失敗するのは避ける。
    if (insError && isMissingColumnError(insError)) {
      console.warn("[routine] 時間・距離の列がまだ無いため、付けずに追加します");
      ({ error: insError } = await supabase.from("routine_items").insert({
        ...base,
        default_weight_kg: values.default_weight_kg,
        default_reps: values.default_reps,
        default_sets: values.default_sets,
      }));
    }

    if (insError) {
      setError(`種目の追加に失敗しました: ${insError.message}`);
    } else {
      setItemExerciseId("");
      setItemForm(emptyItemForm("weight"));
      await load();
    }
    setSaving(false);
  };


  const deleteItem = async (itemId: string) => {
    const supabase = createClient();
    const { error: delError } = await supabase
      .from("routine_items")
      .delete()
      .eq("id", itemId);
    if (delError) {
      setError(`削除に失敗しました: ${delError.message}`);
    } else {
      await load();
    }
  };

  const startEditItem = (item: RoutineItemWithExercise) => {
    const measurement = measurementOf(item);
    setEditItemId(item.id);
    setEditMeasurement(measurement);
    setEditForm(toItemForm(measurement, item));
  };

  const saveEditItem = async () => {
    if (!editItemId) return;
    setSaving(true);
    setError(null);
    const supabase = createClient();
    const values = toItemValues(editMeasurement, editForm);
    let { error: updError } = await supabase
      .from("routine_items")
      .update(values)
      .eq("id", editItemId);

    // 列がまだ無い場合(マイグレーション待ち)は、古い列だけで保存し直す
    if (updError && isMissingColumnError(updError)) {
      console.warn("[routine] 時間・距離の列がまだ無いため、付けずに保存します");
      ({ error: updError } = await supabase
        .from("routine_items")
        .update({
          default_weight_kg: values.default_weight_kg,
          default_reps: values.default_reps,
          default_sets: values.default_sets,
        })
        .eq("id", editItemId));
    }

    if (updError) {
      setError(`更新に失敗しました: ${updError.message}`);
    } else {
      setEditItemId(null);
      await load();
    }
    setSaving(false);
  };

  /** ドラッグ&ドロップの結果を sort_order として保存する */
  const reorderItems = async (
    routine: RoutineWithItems,
    next: RoutineItemWithExercise[]
  ) => {
    const renumbered = next.map((item, index) => ({
      ...item,
      sort_order: index + 1,
    }));
    // 先に画面を動かして、保存待ちで固まらないようにする
    setRoutines((prev) =>
      prev.map((r) =>
        r.id === routine.id ? { ...r, routine_items: renumbered } : r
      )
    );
    const supabase = createClient();
    const results = await Promise.all(
      renumbered.map((item) =>
        supabase
          .from("routine_items")
          .update({ sort_order: item.sort_order })
          .eq("id", item.id)
      )
    );
    const failed = results.find((r) => r.error);
    if (failed?.error) {
      setError(`並び順の保存に失敗しました: ${failed.error.message}`);
      await load();
    }
  };

  return (
    <main className="p-4">
      <div className="mb-4 flex items-center justify-between gap-2">
        <h1 className="flex items-center gap-2 text-xl font-bold">
          <ClipboardList aria-hidden size={20} strokeWidth={2} />
          ルーティン
        </h1>
        <HelpButton tour="routines" />
      </div>
      <p className="mb-4 text-xs text-gray-500">
        「胸の日」「脚の日」のような種目の組み合わせを保存しておくと、記録ページからワンタップでその日の記録に展開できます。
        種目の順番は
        <GripVertical
          aria-hidden
          size={14}
          className="mx-0.5 inline-block align-text-bottom text-gray-400"
        />
        を長押ししてドラッグすると並べ替えられます。
      </p>

      {error && (
        <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-600">
          {error}
        </p>
      )}

      {/* 作成フォーム */}
      <form
        onSubmit={addRoutine}
        data-tour="routines-create"
        className="mb-4 rounded-xl bg-white p-3 shadow-sm"
      >
        <h2 className="mb-2 text-sm font-semibold text-gray-600">
          ルーティンを作成
        </h2>
        <div className="flex gap-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="例: 胸の日"
            className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2"
          />
          <button
            type="submit"
            disabled={saving || !newName.trim()}
            className="shrink-0 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white active:opacity-80 disabled:opacity-40"
          >
            作成
          </button>
        </div>
      </form>

      {loading ? (
        <p className="py-6 text-center text-sm text-gray-400">読み込み中...</p>
      ) : routines.length === 0 ? (
        <p className="rounded-xl bg-white py-8 text-center text-sm text-gray-400 shadow-sm">
          まだルーティンがありません
        </p>
      ) : (
        <ul className="space-y-3">
          {routines.map((routine) => {
            const items = routine.routine_items;
            const isOpen = openId === routine.id;
            return (
              <li key={routine.id} className="rounded-xl bg-white p-3 shadow-sm">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="truncate font-bold">{routine.name}</p>
                  <div className="flex shrink-0 gap-1">
                    <button
                      data-tour="routines-add-item"
                      onClick={() => {
                        setOpenId(isOpen ? null : routine.id);
                        setItemExerciseId("");
                      }}
                      className="rounded-lg bg-gray-100 px-3 py-1.5 text-sm active:bg-gray-200"
                    >
                      {isOpen ? "閉じる" : "種目を追加"}
                    </button>
                    <button
                      onClick={() => deleteRoutine(routine)}
                      className="rounded-lg bg-red-50 px-3 py-1.5 text-sm text-red-600 active:bg-red-100"
                    >
                      削除
                    </button>
                  </div>
                </div>

                {items.length === 0 ? (
                  <p className="text-sm text-gray-400">種目がありません</p>
                ) : (
                  <SortableList
                    items={items}
                    onReorder={(next) => reorderItems(routine, next)}
                    itemLabel="種目"
                    className="space-y-1"
                  >
                    {(item, { dragHandle }) =>
                      editItemId === item.id ? (
                        <div className="rounded-lg bg-gray-50 p-2">
                          <p className="mb-2 truncate text-sm font-semibold">
                            {item.exercises?.name ?? "(削除された種目)"}
                          </p>
                          <p className="mb-2 text-xs text-gray-400">
                            {measurementSpec(editMeasurement).label}
                          </p>
                          <ItemFields
                            measurement={editMeasurement}
                            form={editForm}
                            onChange={setEditForm}
                            idPrefix={`routine-edit-${item.id}`}
                          />
                          <div className="flex gap-2">
                            <button
                              onClick={saveEditItem}
                              disabled={saving}
                              className="flex-1 rounded-lg bg-blue-600 py-2 text-sm font-semibold text-white active:opacity-80 disabled:opacity-40"
                            >
                              保存
                            </button>
                            <button
                              onClick={() => setEditItemId(null)}
                              className="flex-1 rounded-lg bg-gray-200 py-2 text-sm font-semibold active:opacity-80"
                            >
                              キャンセル
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div data-tour="routines-item" className="flex items-center gap-1">
                          {dragHandle}
                          <span className="min-w-0 flex-1 truncate text-sm text-gray-700">
                            {item.exercises?.name ?? "(削除された種目)"}
                          </span>
                          <span className="shrink-0 text-xs tabular-nums text-gray-500">
                            {formatRoutineItem(measurementOf(item), item)}
                          </span>
                          <button
                            onClick={() => startEditItem(item)}
                            className="shrink-0 rounded-lg bg-gray-100 px-2 py-1.5 text-xs active:bg-gray-200"
                          >
                            編集
                          </button>
                          <button
                            onClick={() => deleteItem(item.id)}
                            className="shrink-0 rounded-lg px-1.5 py-1.5 text-sm text-red-500 active:bg-red-50"
                            aria-label={`${item.exercises?.name ?? "この種目"}をルーティンから外す`}
                          >
                            <X aria-hidden size={16} />
                          </button>
                        </div>
                      )
                    }
                  </SortableList>
                )}

                {isOpen && (
                  <div className="mt-3 border-t border-gray-100 pt-3">
                    <select
                      value={itemExerciseId}
                      onChange={(e) => pickExercise(e.target.value)}
                      className="mb-2 w-full rounded-lg border border-gray-300 px-3 py-2"
                    >
                      <option value="">種目を選択</option>
                      {exercises.map((ex) => (
                        <option key={ex.id} value={ex.id}>
                          {ex.muscle_group ? `[${ex.muscle_group}] ` : ""}
                          {ex.name}
                        </option>
                      ))}
                    </select>

                    {/*
                      入力欄は種目を選んでから出す。

                      選ぶ前から「重量 / 回数 / セット」を出していると、
                      有酸素の種目を選んでも欄が変わっていないように見える
                      (何を選んでも同じ欄が最初から出ているため)。
                      出す欄は種目の「記録のしかた」で変わるので、
                      先に種目を決めてもらう。
                    */}
                    {itemExerciseId ? (
                      <>
                        <p className="mb-2 text-xs text-gray-400">
                          {measurementSpec(selectedMeasurement).label} ·{" "}
                          {measurementSpec(selectedMeasurement).hint}
                        </p>
                        <ItemFields
                          measurement={selectedMeasurement}
                          form={itemForm}
                          onChange={setItemForm}
                          idPrefix={`routine-add-${routine.id}`}
                        />
                      </>
                    ) : (
                      <p className="mb-2 rounded-lg bg-gray-50 py-3 text-center text-xs text-gray-500">
                        種目を選ぶと、その種目に合った入力欄が出ます
                      </p>
                    )}
                    <button
                      onClick={() => addItem(routine)}
                      disabled={saving || !itemExerciseId}
                      className="w-full rounded-lg bg-blue-600 py-2 text-sm font-semibold text-white active:opacity-80 disabled:opacity-40"
                    >
                      このルーティンに追加
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
