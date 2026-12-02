-- When a task was ticked, to tell "done on the day" from "done later".
alter table fortoday.tasks add column if not exists done_at timestamptz;
