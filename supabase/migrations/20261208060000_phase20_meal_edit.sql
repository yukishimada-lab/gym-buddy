-- ============================================================
-- gym-buddy / Phase 20: 連携トークンで食事を「見る・直す・消す」
--
-- 目的:
--   Phase 18 のトークンは食事を追加することしかできなかった。
--   チャットで「さっきのラーメン消して」「グラム数間違えた」と
--   言われても直せないので、見る・直す・消すを足す。
--
--   消すには「どれを消すか」を先に探す必要があるので、
--   読み取りもここで初めて許すことになる。
--
-- ★ 広げる範囲は meal_logs の中だけ
--   体重・トレーニング・マイ商品などには触れない。
--   消せるのは 1 回に 1 件だけで、まとめ消しはできない。
--   どの関数も、トークンの持ち主の行しか見えない・触れない。
--
-- ★ 既存データを消さない設計です。
--   - 追加するのは関数だけ。テーブルも列も変えません
--   - import_meals は中身を共通化しただけで、動きは変わりません
--   - 何度実行しても結果が変わりません(冪等)
--
-- 実行順の前提: Phase 1 → … → Phase 18 → Phase 20
-- ============================================================

-- ------------------------------------------------------------
-- 0. トークンを照合する共通部分
--
--    4 つの関数が同じ照合をするので、ここにまとめる。
--    これ自体は anon に見せない(トークンの総当たりに使われないように)。
--    security definer の関数の中からは、権限なしで呼べる。
-- ------------------------------------------------------------
create or replace function public.token_user(p_token text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_token_id uuid;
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

  update public.api_tokens set last_used_at = now() where id = v_token_id;
  return v_user_id;
end;
$$;

comment on function public.token_user is
  '連携トークンを照合して持ち主を返す。外からは呼べない(内部用)。';

revoke all on function public.token_user(text) from public;
revoke all on function public.token_user(text) from anon;
revoke all on function public.token_user(text) from authenticated;

/** 日本時間の今日 */
create or replace function public.today_jst()
returns date
language sql
immutable
set search_path = public, pg_temp
as $$ select ((now() at time zone 'UTC') + interval '9 hours')::date $$;

-- ------------------------------------------------------------
-- 1. 追加(Phase 18 から動きは変えない。照合だけ共通部分に寄せた)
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
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_item jsonb;
  v_count integer := 0;
  v_name text;
begin
  v_user_id := public.token_user(p_token);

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

  return v_count;
end;
$$;

-- ------------------------------------------------------------
-- 2. 見る
--
--    1 日分だけ返す。全期間を一度に吸い出せないようにしておく。
--    消したり直したりするのに id が要るので、id も返す。
-- ------------------------------------------------------------
create or replace function public.list_meals(
  p_token text,
  p_meal_date date default null
)
returns table (
  id uuid,
  meal_date date,
  meal_type text,
  food_name text,
  amount_g numeric,
  protein_g numeric,
  fat_g numeric,
  carbs_g numeric,
  calories numeric
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_date date;
begin
  v_user_id := public.token_user(p_token);
  v_date := coalesce(p_meal_date, public.today_jst());

  return query
    select m.id, m.meal_date, m.meal_type, m.food_name, m.amount_g,
           m.protein_g, m.fat_g, m.carbs_g, m.calories
      from public.meal_logs m
     where m.user_id = v_user_id
       and m.meal_date = v_date
     order by m.created_at;
end;
$$;

comment on function public.list_meals is
  '連携トークンで、その日の食事記録だけを読む。1 日分より多くは返さない。';

-- ------------------------------------------------------------
-- 3. 消す(1 回に 1 件だけ)
--
--    まとめ消しの口は作らない。間違いやトークンの悪用で
--    一気に消えることがないようにするため。
-- ------------------------------------------------------------
create or replace function public.delete_meal(p_token text, p_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_name text;
begin
  v_user_id := public.token_user(p_token);

  delete from public.meal_logs
   where id = p_id and user_id = v_user_id
   returning food_name into v_name;

  if v_name is null then
    raise exception 'meal not found' using errcode = 'P0002';
  end if;

  return v_name;
end;
$$;

comment on function public.delete_meal is
  '連携トークンで食事記録を 1 件消す。まとめ消しはできない。';

-- ------------------------------------------------------------
-- 4. 直す(1 回に 1 件だけ / 渡された項目だけ)
--
--    渡されなかった項目はそのまま残す。
--    「グラム数だけ直す」ができるようにするため。
-- ------------------------------------------------------------
create or replace function public.update_meal(
  p_token text,
  p_id uuid,
  p_patch jsonb
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_name text;
begin
  v_user_id := public.token_user(p_token);

  if jsonb_typeof(p_patch) <> 'object' then
    raise exception 'patch must be an object' using errcode = '22023';
  end if;

  if p_patch ? 'meal_type'
     and (p_patch ->> 'meal_type') not in ('breakfast','lunch','dinner','snack') then
    raise exception 'invalid meal_type' using errcode = '22023';
  end if;

  update public.meal_logs m set
    food_name = case when p_patch ? 'name'
      then coalesce(left(nullif(btrim(p_patch ->> 'name'), ''), 60), m.food_name)
      else m.food_name end,
    meal_type = case when p_patch ? 'meal_type'
      then p_patch ->> 'meal_type' else m.meal_type end,
    meal_date = case when p_patch ? 'meal_date'
      then (p_patch ->> 'meal_date')::date else m.meal_date end,
    -- 量は「分からない」(null)にもできるようにしておく(外食など)
    amount_g = case when p_patch ? 'amount_g' then (
        case when jsonb_typeof(p_patch -> 'amount_g') = 'null' then null
             else least(greatest((p_patch ->> 'amount_g')::numeric, 0), 10000) end
      ) else m.amount_g end,
    protein_g = case when p_patch ? 'protein_g'
      then least(greatest(coalesce((p_patch ->> 'protein_g')::numeric, 0), 0), 2000)
      else m.protein_g end,
    fat_g = case when p_patch ? 'fat_g'
      then least(greatest(coalesce((p_patch ->> 'fat_g')::numeric, 0), 0), 2000)
      else m.fat_g end,
    carbs_g = case when p_patch ? 'carbs_g'
      then least(greatest(coalesce((p_patch ->> 'carbs_g')::numeric, 0), 0), 2000)
      else m.carbs_g end,
    calories = case when p_patch ? 'calories'
      then least(greatest(coalesce((p_patch ->> 'calories')::numeric, 0), 0), 20000)
      else m.calories end
   where m.id = p_id and m.user_id = v_user_id
   returning m.food_name into v_name;

  if v_name is null then
    raise exception 'meal not found' using errcode = 'P0002';
  end if;

  return v_name;
end;
$$;

comment on function public.update_meal is
  '連携トークンで食事記録を 1 件直す。渡された項目だけを変える。';

-- 匿名の呼び出しを許す(トークンが無ければ関数の中で弾かれる)
grant execute on function public.import_meals(text, date, text, jsonb) to anon, authenticated;
grant execute on function public.list_meals(text, date) to anon, authenticated;
grant execute on function public.delete_meal(text, uuid) to anon, authenticated;
grant execute on function public.update_meal(text, uuid, jsonb) to anon, authenticated;
