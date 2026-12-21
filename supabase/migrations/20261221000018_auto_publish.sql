-- Automatic publishing (Adjisena, 21 Dec 2026): the website rebuilds by itself after console changes,
-- so nobody has to press Publish. The Publish button stays as a backup.
--
--  * Only changes that touch the live site count: a row that is on the website before or after the change
--    (published = true on either side). Editing a hidden item, or a contributor's draft waiting for review,
--    never starts a rebuild; drafts only reach the content tables when an editor approves them.
--  * Debounce: a pg_cron job looks every minute. It rebuilds once the last live change is at least
--    60 seconds old, so a burst of edits goes out as one build. If edits keep coming, it rebuilds anyway
--    10 minutes after the first one. Never sooner than 2 minutes after the previous rebuild.
--  * An aborted rebuild is respected: the changes it held wait for the next change or a manual Publish.
--  * A rebuild the deploy hook refused is retried once, 10 minutes later.
--  * The owner can switch it off in Website settings (cms.settings auto_publish = 'off').
create extension if not exists pg_cron;

-- log whether a change touches the live site (on the website before or after it)
create or replace function cms.log_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r jsonb := to_jsonb(coalesce(new, old));
begin
  insert into cms.log (staff_id, action, entity, entity_id, detail)
  values ((select id from cms.current_staff()), lower(tg_op), tg_table_name, r->>'id',
          jsonb_build_object('label', coalesce(r->>'title_en', r->>'title', r->>'name', r->>'title_id', r->>'slug'),
                             'published', r->'published',
                             'live', coalesce((to_jsonb(new)->>'published')::boolean, false)
                                  or coalesce((to_jsonb(old)->>'published')::boolean, false)));
  return null;
end $$;

-- a logged content change that the public website can see (older rows without "live" fall back to "published")
create or replace function cms.is_live_change(l cms.log) returns boolean
language sql immutable set search_path = '' as $$
  select l.entity in ('people', 'publications', 'news', 'careers', 'partners', 'pitch_decks')
     and l.action in ('insert', 'update', 'delete')
     and coalesce((l.detail->>'live')::boolean, (l.detail->>'published')::boolean, true)
$$;

create or replace function cms.fire_deploy_hook(p_staff uuid, p_note text) returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare v_url text; v_req bigint;
begin
  select value into v_url from cms.settings where key = 'deploy_hook_url';
  if v_url is null or v_url not like 'https://api.cloudflare.com/%' then return null; end if;
  select net.http_post(url := v_url, body := '{}'::jsonb, headers := '{"Content-Type": "application/json"}'::jsonb) into v_req;
  insert into cms.publishes (staff_id, request_id, note) values (p_staff, v_req, p_note);
  insert into cms.log (staff_id, action, entity, detail)
  values (p_staff, case when p_note like 'auto%' then 'auto_publish' else 'publish' end, 'site', jsonb_build_object('note', p_note));
  return v_req;
end $$;

-- run by pg_cron every minute
create or replace function cms.auto_publish() returns text
language plpgsql volatile security definer set search_path = '' as $$
declare last cms.publishes; v_first timestamptz; v_newest timestamptz; v_staff uuid; v_status int; v_err text;
begin
  if coalesce((select value from cms.settings where key = 'auto_publish'), 'on') <> 'on' then return 'off'; end if;
  if not exists (select 1 from cms.settings where key = 'deploy_hook_url' and value like 'https://api.cloudflare.com/%') then return 'no hook'; end if;
  perform pg_advisory_xact_lock(hashtext('ieef_publish'));
  select * into last from cms.publishes order by at desc limit 1;
  if last.at > now() - interval '2 minutes' then return 'rebuild just started'; end if;

  select min(l.at), max(l.at), (array_agg(l.staff_id order by l.at desc))[1]
    into v_first, v_newest, v_staff
    from cms.log l where l.at > coalesce(last.at, '-infinity'::timestamptz) and cms.is_live_change(l);

  if v_newest is null then
    -- nothing new: retry once if the last rebuild request was refused
    select r.status_code, r.error_msg into v_status, v_err from net._http_response r where r.id = last.request_id;
    if last.id is not null and last.cancelled_at is null and coalesce(last.note, '') <> 'auto-retry'
       and last.at < now() - interval '10 minutes' and (v_status >= 300 or v_err is not null) then
      perform cms.fire_deploy_hook(last.staff_id, 'auto-retry');
      return 'retried';
    end if;
    return 'up to date';
  end if;
  if v_newest > now() - interval '60 seconds' and v_first > now() - interval '10 minutes' then return 'waiting for edits to settle'; end if;
  perform cms.fire_deploy_hook(v_staff, 'auto');
  return 'rebuild started';
end $$;

-- manual Publish (backup): same hook, same lock
create or replace function public.console_publish(p_note text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare st cms.staff := cms.require(array['owner', 'admin', 'editor']); last timestamptz;
begin
  if not exists (select 1 from cms.settings where key = 'deploy_hook_url' and value like 'https://api.cloudflare.com/%') then
    raise exception 'Publishing is not set up yet. Ask the owner to add the deploy hook.';
  end if;
  perform pg_advisory_xact_lock(hashtext('ieef_publish'));
  select max(at) into last from cms.publishes where cancelled_at is null;
  if last > now() - interval '2 minutes' then raise exception 'A rebuild was started less than 2 minutes ago. It already includes your changes.'; end if;
  perform cms.fire_deploy_hook(st.id, p_note);
  return jsonb_build_object('ok', true, 'at', now());
end $$;

create or replace function public.console_publish_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare st cms.staff := cms.require(array['owner', 'admin', 'editor', 'contributor']); last cms.publishes; v_newest timestamptz; v_first timestamptz;
begin
  select * into last from cms.publishes order by at desc limit 1;
  select min(l.at), max(l.at) into v_first, v_newest from cms.log l
   where l.at > coalesce(last.at, '-infinity'::timestamptz) and cms.is_live_change(l);
  return jsonb_build_object(
    'configured', exists (select 1 from cms.settings where key = 'deploy_hook_url' and value like 'https://%'),
    'abort_configured', exists (select 1 from cms.settings where key = 'cf_api_token' and length(value) > 20),
    'auto', coalesce((select value from cms.settings where key = 'auto_publish'), 'on') = 'on',
    'last_at', last.at, 'last_by', (select name from cms.staff where id = last.staff_id),
    'last_auto', coalesce(last.note like 'auto%', false),
    'cancelled_at', last.cancelled_at, 'cancelled_by', (select name from cms.staff where id = last.cancelled_by),
    'last_response', (select jsonb_build_object('status', r.status_code, 'error', r.error_msg)
                        from net._http_response r where r.id = last.request_id),
    'pending_changes', (select count(*) from cms.log l
                         where cms.is_live_change(l)
                           and l.at > coalesce((select max(at) from cms.publishes where cancelled_at is null), '-infinity'::timestamptz)),
    -- when the automatic rebuild is expected (cron runs each minute, so up to a minute later)
    'auto_at', case when v_newest is null then null
                    else greatest(least(v_newest + interval '60 seconds', v_first + interval '10 minutes'),
                                  coalesce(last.at, '-infinity'::timestamptz) + interval '2 minutes') end,
    'pending_drafts', (select count(*) from cms.drafts where status = 'pending'));
end $$;

-- owner only: switch automatic publishing on or off
create or replace function public.console_set_auto_publish(p_on boolean) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare st cms.staff := cms.require(array['owner']);
begin
  insert into cms.settings (key, value) values ('auto_publish', case when p_on then 'on' else 'off' end)
  on conflict (key) do update set value = excluded.value;
  insert into cms.log (staff_id, action, entity, detail) values (st.id, 'auto_publish_set', 'site', jsonb_build_object('on', p_on));
  return jsonb_build_object('ok', true, 'auto', p_on);
end $$;

revoke all on function cms.is_live_change(cms.log), cms.fire_deploy_hook(uuid, text), cms.auto_publish() from public, anon, authenticated;
revoke all on function public.console_set_auto_publish(boolean) from public, anon;
grant execute on function public.console_set_auto_publish(boolean) to authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'ieef-auto-publish';
select cron.schedule('ieef-auto-publish', '* * * * *', $$select cms.auto_publish()$$);
