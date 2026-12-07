-- ============================================================
-- gym-buddy / Phase 18: 外部から食事を追加するための連携トークン
--
-- 目的:
--   Claude とのチャットで決めた食事を、リンクやコピペを挟まずに
--   そのままアプリへ記録できるようにする。
--
--   ただし Supabase の管理者キー(service_role)を外部に渡すのは避ける。
--   あれは全テーブルを無制限に読み書きできるので、食事だけに絞れない。
--
--   そこで「食事を 1 件追加することしかできない」トークンを作る。
--   - トークン本体は保存しない(SHA-256 のハッシュだけを持つ)
--   - できるのは meal_logs への追加だけ。読み取りも削除もできない
--   - 行はいつでも消せる(= 即座に無効化できる)
--
-- ★ 既存データを消さない設計です。
--   - 追加するのはテーブル 1 つと関数 1 つだけ
--   - 既存の記録には一切触れません
--   - 何度実行しても結果が変わりません(冪等)
--
-- 実行順の前提: Phase 1 → … → Phase 16 → Phase 18
-- ============================================================

-- ------------------------------------------------------------
-- 1. トークン置き場
--
--    token_hash は sha256(トークン) の 16 進文字列。
--    本体は発行時に一度表示するだけで、どこにも残さない。
-- ------------------------------------------------------------
create table if not exists public.api_tokens (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  name         text not null default '連携トークン',
  token_hash   text not null unique,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz
);

create index if not exists api_tokens_user_idx on public.api_tokens (user_id);

comment on table public.api_tokens is
  '外部(Claude とのチャットなど)から食事を追加するためのトークン。'
  '本体は保存せず sha256 のハッシュだけを持つ。行を消せば即座に無効になる。';

alter table public.api_tokens enable row level security;

-- 本人だけが自分のトークンを一覧・発行・削除できる。
-- token_hash は読めるが、ハッシュなので本体は復元できない。
do $$
begin
  if not exists (
    select 1 from pg_policies
     where tablename = 'api_tokens' and policyname = 'api_tokens_select_own'
  ) then
    create policy api_tokens_select_own on public.api_tokens
      for select using (auth.uid() = user_id);
  end if;

  if not exists (
    select 1 from pg_policies
     where tablename = 'api_tokens' and policyname = 'api_tokens_insert_own'
  ) then
    create policy api_tokens_insert_own on public.api_tokens
      for insert with check (auth.uid() = user_id);
  end if;

  if not exists (
    select 1 from pg_policies
     where tablename = 'api_tokens' and policyname = 'api_tokens_delete_own'
  ) then
    create policy api_tokens_delete_own on public.api_tokens
      for delete using (auth.uid() = user_id);
  end if;
end $$;

-- ------------------------------------------------------------
-- 2. 食事を追加する関数
--
--    security definer で動かすので、ログインしていなくても
--    「正しいトークンを持っていれば」その人の食事を追加できる。
--    逆に言えば、この関数でできることが権限のすべて。
--    読み取りも、削除も、他のテーブルも触れない。
-- ------------------------------------------------------------
create or replace function public.import_meals(
  p_token text,
  p_meal_date date,
  p_meal_type text,
  p_items jsonb
)
returns integer
language plpgsql
security definer
-- search_path を固定して、呼び出し側の設定で関数の中身がすり替わるのを防ぐ
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_token_id uuid;
  v_item jsonb;
  v_count integer := 0;
  v_name text;
begin
  if p_token is null or length(p_token) < 20 then
    raise exception 'invalid token' using errcode = '28000';
  end if;

  select id, user_id into v_token_id, v_user_id
    from public.api_tokens
   where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');

  if v_user_id is null then
    raise exception 'invalid token' using errcode = '28000';
  end if;

  if p_meal_type not in ('breakfast', 'lunch', 'dinner', 'snack') then
    raise exception 'invalid meal_type' using errcode = '22023';
  end if;

  if jsonb_typeof(p_items) <> 'array' then
    raise exception 'items must be an array' using errcode = '22023';
  end if;

  -- 1 回に入れられるのは 20 件まで(壊れた呼び出しで大量に入らないように)
  if jsonb_array_length(p_items) > 20 then
    raise exception 'too many items' using errcode = '22023';
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_name := nullif(btrim(coalesce(v_item ->> 'name', '')), '');
    -- 名前の無い品目は黙って飛ばす(数値だけの行を作らない)
    continue when v_name is null;

    insert into public.meal_logs (
      user_id, meal_date, meal_type, food_name,
      amount_g, protein_g, fat_g, carbs_g, calories
    ) values (
      v_user_id,
      p_meal_date,
      p_meal_type,
      left(v_name, 60),
      least(greatest(coalesce((v_item ->> 'amount_g')::numeric, 0), 0), 10000),
      least(greatest(coalesce((v_item ->> 'protein_g')::numeric, 0), 0), 2000),
      least(greatest(coalesce((v_item ->> 'fat_g')::numeric, 0), 0), 2000),
      least(greatest(coalesce((v_item ->> 'carbs_g')::numeric, 0), 0), 2000),
      least(greatest(coalesce((v_item ->> 'calories')::numeric, 0), 0), 20000)
    );
    v_count := v_count + 1;
  end loop;

  update public.api_tokens set last_used_at = now() where id = v_token_id;

  return v_count;
end;
$$;

comment on function public.import_meals is
  '連携トークンを使って食事を追加する。できるのは meal_logs への追加だけで、'
  '読み取り・削除・他テーブルへのアクセスはできない。';

-- 匿名の呼び出しを許す(トークンが無ければ関数の中で弾かれる)
grant execute on function public.import_meals(text, date, text, jsonb) to anon;
grant execute on function public.import_meals(text, date, text, jsonb) to authenticated;
