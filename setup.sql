create table public.kakeibo_parts (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  key text not null,
  data text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);
-- 本人だけが自分の行を読み書きできる
alter table public.kakeibo_parts enable row level security;
create policy "own rows" on public.kakeibo_parts for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
grant select, insert, update on public.kakeibo_parts to authenticated;
