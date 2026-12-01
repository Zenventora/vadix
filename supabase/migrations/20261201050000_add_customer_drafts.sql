create table if not exists public.vadix_customer_drafts (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.vadix_customer_sites(id) on delete cascade,
  account_user_id text not null,
  file_path text not null,
  content text not null,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique(site_id, file_path)
);

create index if not exists vadix_customer_drafts_site_updated_idx
  on public.vadix_customer_drafts(site_id, updated_at desc);

alter table public.vadix_customer_drafts enable row level security;
revoke all on public.vadix_customer_drafts from anon, authenticated;