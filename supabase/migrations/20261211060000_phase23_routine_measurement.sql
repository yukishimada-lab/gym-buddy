-- ============================================================
-- gym-buddy / Phase 23: ルーティンも「記録のしかた」に合わせる
--
-- 目的:
--   Phase 16 で種目ごとに記録のしかた(重量 / 補助 / 回数 / 時間 / 距離+時間)
--   を選べるようにしたが、ルーティンの目標値は
--   重量・回数・セットの 3 つしか持っていなかった。
--
--   そのため、早歩き(距離+時間)のルーティンが「10回 × 1set」と
--   表示され、ワイドチンニング(補助 × 回数)の目標が「重量(kg)」
--   として聞かれていた。
--
--   workout_sets と同じように、時間と距離の置き場を足す。
--
-- ★ 既存データを消さない設計です。
--   - 列を 2 つ足すだけ。既存の目標値(重量・回数・セット)には触れません
--   - 既存の行はどちらも 0 になるだけです
--   - 何度実行しても結果が変わりません(冪等)
--
-- 実行順の前提: Phase 1 → … → Phase 22 → Phase 23
-- ============================================================

alter table public.routine_items
  add column if not exists default_duration_sec integer not null default 0
    check (default_duration_sec >= 0);

alter table public.routine_items
  add column if not exists default_distance_m numeric(9, 2) not null default 0
    check (default_distance_m >= 0);

comment on column public.routine_items.default_duration_sec is
  '時間・有酸素の種目の目標時間(秒)。それ以外の種目では 0。';
comment on column public.routine_items.default_distance_m is
  '有酸素の種目の目標距離(m)。それ以外の種目では 0。';
