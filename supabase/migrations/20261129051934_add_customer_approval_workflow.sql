create table if not exists public.vadix_customer_sites (
  id uuid primary key default gen_random_uuid(),
  account_user_id text not null,
  customer_name text not null,
  customer_email text,
  website_url text not null,
  provider text not null check (provider in ('github','gitlab')),
  repository_owner text not null,
  repository_name text not null,
  repository_branch text not null default 'main',
  project_root text not null default '/',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(account_user_id, website_url)
);
create index if not exists vadix_customer_sites_account_idx on public.vadix_customer_sites(account_user_id);

create table if not exists public.vadix_approval_requests (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.vadix_customer_sites(id) on delete cascade,
  account_user_id text not null,
  customer_name text not null,
  customer_email text,
  website_url text not null,
  snapshot jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending','in_review','approved','rejected','published')),
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by text,
  admin_notes text,
  zip_storage_path text
);
create index if not exists vadix_approval_requests_status_date_idx on public.vadix_approval_requests(status, submitted_at desc);

alter table public.vadix_customer_sites enable row level security;
alter table public.vadix_approval_requests enable row level security;
revoke all on public.vadix_customer_sites from anon, authenticated;
revoke all on public.vadix_approval_requests from anon, authenticated;
