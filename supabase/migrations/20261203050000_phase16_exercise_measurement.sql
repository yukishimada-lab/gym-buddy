-- ============================================================
-- gym-buddy / Phase 16: 種目ごとの「記録のしかた」
--
-- 目的:
--   すべての種目を「重量 × 回数」で記録していたが、それでは足りない種目がある。
--
--   - 有酸素(ランニングなど)は「何km を何分」で、重量も回数も無い
--   - チンニングのアシストマシンは「何kg の補助を使って何回」であり、
--     補助の重さは軽いほど強い。普通の重量と同じに扱うと、
--     補助を増やした(= 弱くなった)ときに「伸びた」と表示されてしまう
--
--   そこで種目ごとに記録のしかたを持たせ、セットには時間と距離を足す。
--
-- ★ 既存データを消さない設計です。
--   - 追加するのは列 3 つだけ(add column if not exists)
--   - exercises.measurement の既定は 'weight' = これまでどおりの記録
--   - 既存のセットは duration_sec / distance_m が 0 になるだけで、
--     重量と回数はそのまま
--   - 何度実行しても結果が変わりません(冪等)
--
-- 実行順の前提: Phase 1 → … → Phase 13 → Phase 16
-- ============================================================

-- ------------------------------------------------------------
-- 1. 種目に「記録のしかた」を持たせる
-- ------------------------------------------------------------
alter table public.exercises
  add column if not exists measurement text not null default 'weight';

comment on column public.exercises.measurement is
  '記録のしかた。weight=重量×回数 / assist=補助×回数(軽いほど強い) / '
  'reps=回数のみ / time=時間 / cardio=距離+時間。既定は weight。';

-- 知らない値が入らないようにする。
-- 制約は add constraint if not exists が使えないので、無いときだけ足す。
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'exercises_measurement_check'
  ) then
    alter table public.exercises
      add constraint exercises_measurement_check
      check (measurement in ('weight', 'assist', 'reps', 'time', 'cardio'));
  end if;
end $$;

-- ------------------------------------------------------------
-- 2. セットに時間と距離を足す
--
--    時間は秒、距離はメートルで持つ。画面では「分」「km」で入力するが、
--    小数の丸めで記録がずれないよう、保存側は細かい単位にしている。
-- ------------------------------------------------------------
alter table public.workout_sets
  add column if not exists duration_sec integer not null default 0
    check (duration_sec >= 0);

alter table public.workout_sets
  add column if not exists distance_m numeric(9, 2) not null default 0
    check (distance_m >= 0);

comment on column public.workout_sets.duration_sec is
  '時間(秒)。time / cardio の種目で使う。それ以外は 0。';
comment on column public.workout_sets.distance_m is
  '距離(m)。cardio の種目で使う。それ以外は 0。';

-- ------------------------------------------------------------
-- 3. 有酸素の種目は、既定を「距離 + 時間」にしておく
--
--    すでに登録してある有酸素の種目を、わざわざ選び直さなくて済むように。
--    ただし本人があとから変えた場合に上書きしないよう、
--    まだ既定('weight')のままのものだけを対象にする。
-- ------------------------------------------------------------
update public.exercises
   set measurement = 'cardio'
 where muscle_group = '有酸素'
   and measurement = 'weight';

-- 初期登録の「プランク」は時間で測る種目なので、こちらも既定を直しておく。
-- 同じく、まだ既定のままのものだけが対象。
update public.exercises
   set measurement = 'time'
 where name = 'プランク'
   and measurement = 'weight';
