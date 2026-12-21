-- Home page "News & articles" strip (just below the hero): the team can choose up to three articles to show there.
-- Chosen ones come first (newest first); free places are filled with the newest published articles,
-- so with nothing chosen the strip simply shows the three newest.
alter table public.news add column if not exists on_home boolean not null default false;

create or replace function public.news_home_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.news where on_home and id <> new.id) >= 3 then
    raise exception 'Three articles are already chosen for the home page. Remove one of them first.'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
revoke all on function public.news_home_limit() from public, anon, authenticated;
drop trigger if exists news_home_limit on public.news;
create trigger news_home_limit before insert or update of on_home on public.news
  for each row when (new.on_home) execute function public.news_home_limit();
