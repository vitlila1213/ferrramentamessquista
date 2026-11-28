-- Barbearia Mesquita · esquema para migração ao Supabase (Postgres)
-- Espelha as coleções do banco local em server/data/db.json.
-- Autenticação: usar Supabase Auth; a tabela profiles guarda o papel (role).

create extension if not exists "pgcrypto";

create type user_role as enum ('admin', 'collaborator', 'client');
create type sub_status as enum ('active', 'paused', 'canceled');
create type appt_status as enum ('scheduled', 'done', 'missed');
create type pay_status as enum ('pending', 'paid');

create table settings (
  id int primary key default 1 check (id = 1),
  shop_name text not null default 'Barbearia Mesquita',
  reminder_eve_hour int not null default 19,
  reminder_day_hour int not null default 8
);
insert into settings default values;

create table profiles (
  id uuid primary key references auth.users on delete cascade,
  name text not null,
  email text,
  phone text,
  role user_role not null default 'client',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table plans (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  price numeric(10,2) not null default 0,
  description text,
  active boolean not null default true
);

create table services (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  price numeric(10,2) not null default 0,
  duration int not null default 30,
  active boolean not null default true
);

create table products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  price numeric(10,2) not null default 0,
  stock int not null default 0,
  active boolean not null default true
);

create table subscriptions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles on delete cascade,
  plan_id uuid not null references plans,
  price numeric(10,2) not null,
  weekday smallint not null check (weekday between 0 and 6), -- 0 = domingo
  time time not null,
  barber_id uuid references profiles,
  default_service_id uuid references services,
  start_date date not null default current_date,
  end_date date,
  status sub_status not null default 'active'
);

create table appointments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles on delete cascade,
  subscription_id uuid not null references subscriptions on delete cascade,
  date date not null,
  time time not null,
  week_key date not null, -- segunda-feira da semana
  service_id uuid references services,
  barber_id uuid references profiles,
  status appt_status not null default 'scheduled',
  notes text default '',
  notified_eve timestamptz,
  notified_day timestamptz,
  completed_at timestamptz,
  completed_by uuid references profiles,
  -- regra: 1 corte por semana por assinatura
  unique (subscription_id, week_key),
  -- regra: a data precisa estar dentro da semana
  check (date between week_key and week_key + 6)
);
create index on appointments (date);
create index on appointments (client_id, date);

create table appointment_products (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references appointments on delete cascade,
  product_id uuid not null references products,
  qty int not null check (qty > 0),
  price numeric(10,2) not null
);

create table payments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles on delete cascade,
  subscription_id uuid not null references subscriptions on delete cascade,
  month char(7) not null, -- YYYY-MM
  amount numeric(10,2) not null,
  status pay_status not null default 'pending',
  paid_at timestamptz,
  method text,
  unique (subscription_id, month)
);

create table push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles on delete cascade,
  endpoint text not null unique,
  keys jsonb not null,
  created_at timestamptz not null default now()
);

-- ---------- RLS ----------
create or replace function my_role() returns user_role language sql stable security definer as
$$ select role from profiles where id = auth.uid() $$;

alter table profiles enable row level security;
alter table plans enable row level security;
alter table services enable row level security;
alter table products enable row level security;
alter table subscriptions enable row level security;
alter table appointments enable row level security;
alter table appointment_products enable row level security;
alter table payments enable row level security;
alter table push_subscriptions enable row level security;
alter table settings enable row level security;

-- catálogo: todos leem, admin escreve
create policy "catalogo leitura" on plans for select using (auth.role() = 'authenticated');
create policy "catalogo admin" on plans for all using (my_role() = 'admin');
create policy "servicos leitura" on services for select using (auth.role() = 'authenticated');
create policy "servicos admin" on services for all using (my_role() = 'admin');
create policy "produtos leitura" on products for select using (auth.role() = 'authenticated');
create policy "produtos admin" on products for all using (my_role() = 'admin');
create policy "settings leitura" on settings for select using (auth.role() = 'authenticated');
create policy "settings admin" on settings for update using (my_role() = 'admin');

-- perfis: cada um vê o seu; equipe vê todos; admin edita
create policy "perfil proprio" on profiles for select using (id = auth.uid() or my_role() in ('admin','collaborator'));
create policy "perfil admin" on profiles for all using (my_role() = 'admin');

-- assinaturas / agendamentos: cliente vê os seus; equipe vê todos
create policy "subs leitura" on subscriptions for select using (client_id = auth.uid() or my_role() in ('admin','collaborator'));
create policy "subs admin" on subscriptions for all using (my_role() = 'admin');
create policy "appt leitura" on appointments for select using (client_id = auth.uid() or my_role() in ('admin','collaborator'));
create policy "appt equipe" on appointments for update using (my_role() in ('admin','collaborator'));
create policy "appt admin" on appointments for all using (my_role() = 'admin');
create policy "appt prod leitura" on appointment_products for select using (my_role() in ('admin','collaborator') or exists (select 1 from appointments a where a.id = appointment_id and a.client_id = auth.uid()));
create policy "appt prod equipe" on appointment_products for all using (my_role() in ('admin','collaborator'));

-- pagamentos: cliente vê os seus; admin gerencia
create policy "pag leitura" on payments for select using (client_id = auth.uid() or my_role() = 'admin');
create policy "pag admin" on payments for all using (my_role() = 'admin');

-- push: cada usuário gerencia as próprias inscrições
create policy "push proprio" on push_subscriptions for all using (user_id = auth.uid());

-- Observação: geração dos cortes semanais, cobranças mensais e o envio dos lembretes
-- (1 dia antes e no dia) devem rodar numa Edge Function agendada (pg_cron) usando a
-- service_role key — mesma lógica de server/logic.js e server/push.js.
