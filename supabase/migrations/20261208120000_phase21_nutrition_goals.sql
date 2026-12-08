-- ============================================================
-- gym-buddy / Phase 21: 1 日の栄養目標
--
-- 目的:
--   「今日あとどれだけ食べられるか」をその場で見たい。
--   いまは合計が出るだけなので、多いのか少ないのかが分からない。
--
--   体の目標(body_goals)は体重・体脂肪率の話なので別物。
--   こちらは 1 日あたりのカロリーと PFC を置く。
--
-- ★ 既存データを消さない設計です。
--   - 追加するのはテーブル 1 つだけ
--   - 既存のテーブルや列には一切触れません
--   - 何度実行しても結果が変わりません(冪等)
--
-- 実行順の前提: Phase 1 → … → Phase 20 → Phase 21
-- ============================================================

create table if not exists public.nutrition_goals (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null unique references auth.users (id) on delete cascade,
  -- どれも任意。決めたものだけ入れて、残りは空のままでよい
  target_calories  numeric(7, 1) check (target_calories  >= 0 and target_calories  <= 20000),
  target_protein_g numeric(6, 1) check (target_protein_g >= 0 and target_protein_g <= 2000),
  target_fat_g     numeric(6, 1) check (target_fat_g     >= 0 and target_fat_g     <= 2000),
  target_carbs_g   numeric(6, 1) check (target_carbs_g   >= 0 and target_carbs_g   <= 2000),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

comment on table public.nutrition_goals is
  '1 日あたりのカロリー・PFC の目標。1 ユーザーにつき 1 件。すべての項目は任意。';

-- updated_at の自動更新(関数は Phase 3 で作ってある)
drop trigger if exists nutrition_goals_set_updated_at on public.nutrition_goals;
create trigger nutrition_goals_set_updated_at
  before update on public.nutrition_goals
  for each row execute function public.set_updated_at();

alter table public.nutrition_goals enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
     where tablename = 'nutrition_goals' and policyname = 'nutrition_goals_select_own'
  ) then
    create policy nutrition_goals_select_own on public.nutrition_goals
      for select using (auth.uid() = user_id);
  end if;

  if not exists (
    select 1 from pg_policies
     where tablename = 'nutrition_goals' and policyname = 'nutrition_goals_insert_own'
  ) then
    create policy nutrition_goals_insert_own on public.nutrition_goals
      for insert with check (auth.uid() = user_id);
  end if;

  if not exists (
    select 1 from pg_policies
     where tablename = 'nutrition_goals' and policyname = 'nutrition_goals_update_own'
  ) then
    create policy nutrition_goals_update_own on public.nutrition_goals
      for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
  end if;

  if not exists (
    select 1 from pg_policies
     where tablename = 'nutrition_goals' and policyname = 'nutrition_goals_delete_own'
  ) then
    create policy nutrition_goals_delete_own on public.nutrition_goals
      for delete using (auth.uid() = user_id);
  end if;
end $$;
