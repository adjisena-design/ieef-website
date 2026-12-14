-- Email alert for every new contact-form message.
-- After a row lands in public.contact_messages, pg_net POSTs it to the website Worker
-- (worker/notify.js), which emails the external-relations team. The call is asynchronous and
-- any failure here is swallowed, so the visitor's message is always saved.
-- Settings (cms.settings): notify_url, notify_secret (same value as the Worker secret NOTIFY_SECRET).

create or replace function cms.notify_contact_message() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_url text; v_secret text;
begin
  select value into v_url from cms.settings where key = 'notify_url';
  select value into v_secret from cms.settings where key = 'notify_secret';
  if v_url is null or v_url not like 'https://%' or v_secret is null then return new; end if;
  perform net.http_post(
    url := v_url,
    body := jsonb_build_object('id', new.id, 'name', new.name, 'email', new.email, 'organization', new.organization,
                               'subject', new.subject, 'message', new.message, 'created_at', new.created_at),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-notify-secret', v_secret),
    timeout_milliseconds := 10000);
  return new;
exception when others then
  raise warning 'contact message alert not sent: %', sqlerrm;
  return new;
end $$;

revoke all on function cms.notify_contact_message() from public, anon, authenticated;

drop trigger if exists contact_messages_notify on public.contact_messages;
create trigger contact_messages_notify after insert on public.contact_messages
  for each row execute function cms.notify_contact_message();
