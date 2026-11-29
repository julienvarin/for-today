-- Today app: everything lives in its own schema, separate from the habits app.
create schema if not exists fortoday;

-- Tasks. `id` is generated on the device so items can be created offline.
create table if not exists fortoday.tasks (
  id          text primary key,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day         date not null,
  text        text not null default '',
  done        boolean not null default false,
  position    integer not null default 0,
  deleted     boolean not null default false,
  updated_at  timestamptz not null default now(),  -- set by the device (last edit wins)
  synced_at   timestamptz not null default now()   -- set by the server (incremental pulls)
);

create index if not exists tasks_user_synced_idx on fortoday.tasks (user_id, synced_at);
create index if not exists tasks_user_day_idx on fortoday.tasks (user_id, day);

-- Last edit wins: an older write never overwrites a newer one.
create or replace function fortoday.tasks_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    new.user_id := old.user_id;
    if new.updated_at < old.updated_at then
      return old;
    end if;
  end if;
  new.synced_at := clock_timestamp();
  return new;
end;
$$;

drop trigger if exists tasks_before_write on fortoday.tasks;
create trigger tasks_before_write
  before insert or update on fortoday.tasks
  for each row execute function fortoday.tasks_before_write();

alter table fortoday.tasks enable row level security;

drop policy if exists "own tasks" on fortoday.tasks;
create policy "own tasks" on fortoday.tasks
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Heartbeat: a scheduled GitHub Action calls this so the free project never idles out.
create table if not exists fortoday.heartbeat (
  id       smallint primary key default 1 check (id = 1),
  beat_at  timestamptz not null default now()
);
alter table fortoday.heartbeat enable row level security;

create or replace function fortoday.heartbeat()
returns timestamptz
language sql
security definer
set search_path = ''
as $$
  insert into fortoday.heartbeat (id, beat_at) values (1, now())
  on conflict (id) do update set beat_at = excluded.beat_at
  returning beat_at;
$$;

-- API access
grant usage on schema fortoday to anon, authenticated;
grant select, insert, update, delete on fortoday.tasks to authenticated;
revoke all on fortoday.heartbeat from anon, authenticated;
revoke all on function fortoday.heartbeat() from public;
grant execute on function fortoday.heartbeat() to anon, authenticated;
revoke all on function fortoday.tasks_before_write() from public, anon, authenticated;
