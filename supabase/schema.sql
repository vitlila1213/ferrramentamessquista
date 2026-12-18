-- Barbearia Mesquita · esquema do banco (Supabase / Postgres)
-- Aplicado automaticamente por:  npm run db:setup
-- Todo acesso passa pela API (server/), que conecta com a connection string.
-- RLS fica ligado SEM políticas: a API pública do Supabase (anon key) não acessa nada.

create extension if not exists pgcrypto;

create table if not exists settings (
  id int primary key default 1 check (id = 1),
  shop_name text not null default 'Barbearia Mesquita',
  reminder_eve_hour int not null default 19,
  reminder_day_hour int not null default 8,
  vapid_public text,
  vapid_private text
);
insert into settings (id) values (1) on conflict do nothing;

create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null default '',
  phone text not null default '',
  role text not null check (role in ('admin', 'collaborator', 'client')),
  password_hash text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists users_email_key on users (lower(email)) where email <> '';

create table if not exists sessions (
  token text primary key,
  user_id uuid not null references users on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists plans (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  price numeric(10,2) not null default 0,
  description text not null default '',
  active boolean not null default true
);

create table if not exists services (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  price numeric(10,2) not null default 0,
  duration int not null default 30,
  active boolean not null default true
);

create table if not exists products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  price numeric(10,2) not null default 0,
  stock int not null default 0,
  active boolean not null default true
);

create table if not exists subscriptions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references users on delete cascade,
  plan_id uuid not null references plans,
  price numeric(10,2) not null,
  weekday smallint not null check (weekday between 0 and 6), -- 0 = domingo
  time text not null,                                         -- HH:MM
  barber_id uuid references users on delete set null,
  default_service_id uuid references services on delete set null,
  start_date date not null default current_date,
  end_date date,
  status text not null default 'active' check (status in ('active', 'paused', 'canceled'))
);
create index if not exists subscriptions_client_idx on subscriptions (client_id);

create table if not exists appointments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references users on delete cascade,
  subscription_id uuid not null references subscriptions on delete cascade,
  date date not null,
  time text not null,
  week_key date not null, -- segunda-feira da semana
  service_id uuid references services on delete set null,
  barber_id uuid references users on delete set null,
  status text not null default 'scheduled' check (status in ('scheduled', 'done', 'missed')),
  notes text not null default '',
  notified_eve timestamptz,
  notified_day timestamptz,
  completed_at timestamptz,
  completed_by uuid references users on delete set null,
  -- 1 corte do próprio cliente por semana: índice one_own_cut_per_week (v7)
  constraint date_in_week check (date between week_key and week_key + 6) -- realocação só na mesma semana
);
create index if not exists appointments_date_idx on appointments (date);
create index if not exists appointments_client_idx on appointments (client_id, date);

create table if not exists appointment_products (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references appointments on delete cascade,
  product_id uuid references products on delete set null,
  name text not null default '',
  qty int not null check (qty > 0),
  price numeric(10,2) not null
);
create index if not exists appointment_products_appt_idx on appointment_products (appointment_id);

create table if not exists payments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references users on delete cascade,
  subscription_id uuid not null references subscriptions on delete cascade,
  month text not null, -- YYYY-MM
  amount numeric(10,2) not null,
  status text not null default 'pending' check (status in ('pending', 'paid')),
  paid_at timestamptz,
  method text
  -- chave única (subscription_id, month, package_no): ver v5 abaixo
);
create index if not exists payments_month_idx on payments (month);

create table if not exists push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  endpoint text not null unique,
  keys jsonb not null,
  created_at timestamptz not null default now()
);

-- ---------- v2: dias fechados, vencimento da assinatura, registro de avisos ----------
-- dias da semana em que a barbearia fecha (0 = domingo)
alter table settings add column if not exists closed_weekdays smallint[] not null default '{0}';
-- dia do mês em que vence a mensalidade (1 a 28)
alter table subscriptions add column if not exists due_day smallint check (due_day between 1 and 28);
update subscriptions set due_day = least(extract(day from start_date)::int, 28) where due_day is null;
-- avisos já enviados (evita mandar o mesmo lembrete de renovação duas vezes)
create table if not exists notification_log (
  key text primary key,
  sent_at timestamptz not null default now()
);

-- ---------- v3: preço do serviço por quem faz, cortes por ciclo ----------
-- price = valor quando o ADM faz; price_collaborator = valor quando um colaborador faz (vazio = mesmo valor)
alter table services add column if not exists price_collaborator numeric(10,2);
-- quantos cortes o cliente tem direito a cada ciclo (de um vencimento ao próximo); vazio = todos os da semana
alter table subscriptions add column if not exists cuts_per_cycle smallint check (cuts_per_cycle between 1 and 8);

-- ---------- v4: comissão do barbeiro (%) ----------
alter table users add column if not exists commission_percent numeric(5,2) check (commission_percent between 0 and 100);

-- ---------- v5: duas formas de cobrança ----------
-- 'monthly' = paga todo dia X (due_day) e tem todos os cortes da semana
-- 'package' = pacote de N cortes (cuts_per_cycle); renova quando termina o último corte
alter table subscriptions add column if not exists billing_mode text not null default 'monthly'
  check (billing_mode in ('monthly', 'package'));
update subscriptions set billing_mode = 'package' where cuts_per_cycle is not null and billing_mode = 'monthly';
-- cobranças de pacote: um mês pode ter dois pacotes, então a chave passa a incluir o número do pacote
alter table payments add column if not exists package_no int not null default 0;
alter table payments add column if not exists due_date date;
alter table payments drop constraint if exists payments_subscription_id_month_key;
create unique index if not exists payments_sub_month_pkg on payments (subscription_id, month, package_no);

-- ---------- v6: serviços adicionais no corte (cobrados à parte, ex.: bigode) ----------
create table if not exists appointment_extras (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references appointments on delete cascade,
  service_id uuid references services on delete set null,
  name text not null default '',
  price numeric(10,2) not null default 0,           -- valor cobrado do cliente
  price_collaborator numeric(10,2),                 -- base da comissão quando um colaborador faz
  created_at timestamptz not null default now()
);
create index if not exists appointment_extras_appt_idx on appointment_extras (appointment_id);

-- ---------- v7: corte usado com parente/amigo (convidado) ----------
-- O cliente corta 1 vez por semana, mas pode usar outro corte do saldo com um convidado.
-- guest_name preenchido = corte de convidado (fora da regra de 1 por semana, mas desconta do total).
alter table appointments add column if not exists guest_name text;
alter table appointments add column if not exists guest_relation text;
-- plano mensal: corte da semana que foi trocado por este (fica como 'transferred' e some da agenda)
alter table appointments add column if not exists replaces_id uuid references appointments on delete set null;
alter table appointments drop constraint if exists appointments_status_check;
alter table appointments add constraint appointments_status_check check (status in ('scheduled', 'done', 'missed', 'transferred'));
create unique index if not exists one_own_cut_per_week on appointments (subscription_id, week_key) where guest_name is null;
alter table appointments drop constraint if exists one_per_week; -- substituída pelo índice acima

-- ---------- v8: apagar cliente mantendo o histórico ----------
-- deleted_at preenchido = cadastro apagado: some da lista e não entra mais no app,
-- mas os cortes feitos e os pagamentos recebidos continuam nos relatórios e no faturamento.
alter table users add column if not exists deleted_at timestamptz;

drop view if exists appointment_view;
create view appointment_view with (security_invoker = true) as
select a.*,
       c.name as client_name,
       c.phone as client_phone,
       s.name as service_name,
       b.name as barber_name,
       coalesce(p.total, 0) as products_total,
       coalesce(p.items, '[]'::json) as products,
       -- valor do serviço conforme quem faz (ADM ou colaborador)
       case when b.role = 'collaborator' then coalesce(s.price_collaborator, s.price) else s.price end as service_price,
       b.role as barber_role,
       coalesce(x.total, 0) as extras_total,
       coalesce(x.items, '[]'::json) as extras
from appointments a
join users c on c.id = a.client_id
left join services s on s.id = a.service_id
left join users b on b.id = a.barber_id
left join lateral (
  select sum(ap.qty * ap.price) as total,
         json_agg(json_build_object('productId', ap.product_id, 'name', ap.name, 'qty', ap.qty, 'price', ap.price)) as items
  from appointment_products ap where ap.appointment_id = a.id
) p on true
left join lateral (
  select sum(ae.price) as total,
         json_agg(json_build_object('serviceId', ae.service_id, 'name', ae.name, 'price', ae.price,
           'commissionBase', case when b.role = 'collaborator' then coalesce(ae.price_collaborator, ae.price) else ae.price end)
           order by ae.created_at) as items
  from appointment_extras ae where ae.appointment_id = a.id
) x on true
where a.status <> 'transferred';

-- Segurança: bloqueia a API REST pública do Supabase para estas tabelas.
alter table settings enable row level security;
alter table users enable row level security;
alter table sessions enable row level security;
alter table plans enable row level security;
alter table services enable row level security;
alter table products enable row level security;
alter table subscriptions enable row level security;
alter table appointments enable row level security;
alter table appointment_products enable row level security;
alter table appointment_extras enable row level security;
alter table payments enable row level security;
alter table push_subscriptions enable row level security;
alter table notification_log enable row level security;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on all tables in schema public from anon, authenticated';
  end if;
end $$;
