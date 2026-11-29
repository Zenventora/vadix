-- Seed the five existing ZenVentora customer websites for the VADIX customer portal.
-- Customer access is matched by the verified ZenVentora account email.
create unique index if not exists vadix_customer_sites_email_lower_uidx
  on public.vadix_customer_sites (lower(customer_email));

insert into public.vadix_customer_sites
  (account_user_id, customer_name, customer_email, website_url, provider, repository_owner, repository_name, repository_branch, project_root)
values
  ('fancycorneronline@gmail.com', 'Fancy Corner', 'fancycorneronline@gmail.com', 'https://fancycorner.in/', 'github', 'Zenventora', 'FS-website', 'main', '/'),
  ('saforahampers@gmail.com', 'Safora Hampers', 'saforahampers@gmail.com', 'https://saforahampers.store/', 'github', 'samsahabdeenm', 'saforahampers', 'main', '/'),
  ('askermobilesudangudi@gmail.com', 'Askar Land Promotors', 'askermobilesudangudi@gmail.com', 'https://askerlandpromotors.online/', 'github', 'samsahabdeenm', 'askerMobiles', 'main', '/'),
  ('bismiboutique64@gmail.com', 'Bismi Boutique', 'bismiboutique64@gmail.com', 'https://bismiboutique.online/', 'github', 'samsahabdeenm', 'bismi-boutique', 'main', '/'),
  ('ularsuvai@gmail.com', 'Ular Suvai', 'ularsuvai@gmail.com', 'https://ularsuvai.in/', 'github', 'samsahabdeenm', 'ularsuvai', 'main', '/')
on conflict ((lower(customer_email))) do update set
  customer_name = excluded.customer_name,
  website_url = excluded.website_url,
  provider = excluded.provider,
  repository_owner = excluded.repository_owner,
  repository_name = excluded.repository_name,
  repository_branch = excluded.repository_branch,
  project_root = excluded.project_root,
  updated_at = now();

-- Keep direct client access disabled; all access is mediated by the verified Edge Function.
alter table public.vadix_customer_sites enable row level security;
alter table public.vadix_approval_requests enable row level security;
revoke all on public.vadix_customer_sites from anon, authenticated;
revoke all on public.vadix_approval_requests from anon, authenticated;
