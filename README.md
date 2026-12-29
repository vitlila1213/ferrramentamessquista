# Barbearia Mesquita · Assinaturas

PWA para gerenciar o clube de assinatura da barbearia: cada cliente paga um valor mensal e corta **1 vez por semana**, em um dia fixo.

- **Front-end:** React + Vite (PWA instalável, 100% responsivo)
- **API:** Express (`server/app.js`) — roda local e como função serverless na Vercel (`api/index.js`)
- **Banco:** Supabase (Postgres) — tabelas em `supabase/schema.sql`
- **Notificações:** Web Push (VAPID) — 1 dia antes e no dia do corte

## Configuração

1. Copie `.env.example` para `.env` e cole a connection string do Supabase em `DATABASE_URL`
   (Supabase › Connect › Connection string › **Transaction pooler**, porta 6543, com a senha).
2. Instale e crie as tabelas:

```powershell
npm install
npm run db:setup
```

`db:setup` cria/atualiza as tabelas e, se o banco estiver vazio, cria dados de demonstração.
Use `npm run db:setup -- --empty` para criar só o administrador, ou `-- --reset` para **apagar tudo** e recriar.

3. Rode local:

```powershell
npm run dev
```

App em http://localhost:5173 · API em http://localhost:3001

### Acessos

Um banco novo (`npm run db:setup` num banco vazio) cria dados de demonstração com o administrador `admin@mesquita.com`. **Troque a senha do administrador no primeiro acesso** (Configurações › Alterar senha).

Barbeiros são criados em **Equipe** (cada um com o próprio login). Clientes cadastrados sem senha recebem `1234`. O cliente entra com e-mail **ou** telefone.

## Deploy na Vercel

1. Em vercel.com › **Add New › Project**, importe o repositório do GitHub (framework: Vite, detectado sozinho).
2. Em **Settings › Environment Variables** adicione:
   - `DATABASE_URL` — a mesma connection string do `.env`
   - `CRON_SECRET` — um texto aleatório longo
3. Deploy. A cada `git push` na `main` a Vercel publica de novo.

Lembretes: o `vercel.json` agenda `/api/cron/reminders` às 8h e 19h (horário de Brasília). Os horários exatos de envio seguem a configuração do painel; a rota é idempotente (nunca envia duas vezes).

## O que cada perfil faz

**Administrador** — painel de faturamento, clientes e assinaturas, mês completo de cada cliente, agenda com realocação (na mesma semana ou, se o cliente avisou que não vem, para outra semana sem contar falta), catálogo (serviços, produtos, planos), relatório completo com CSV/impressão, equipe e configurações.

**Barbeiro (colaborador)** — login próprio (criado em Equipe); vê só a própria agenda, sem nenhum valor; registra corte (serviço + produtos) e faltas.

Também no admin: lançar um corte já feito em qualquer semana livre (usa um corte liberado ou, se o pacote acabou, conta no seguinte e deixa a cobrança pendente), escolher o dia em que o cliente pagou (e corrigir depois, no histórico de pagamentos), vencimento da mensalidade por cliente (dia 1–28), card de vencimentos próximos/vencidos com WhatsApp e "Pago", lembrete push de renovação (3 dias antes e no dia), quem faltou no mês, selo pago/pendente na lista de clientes, histórico completo de cortes e pagamentos na ficha e dias em que a barbearia fecha (padrão: domingo).

**Cliente** — próximo corte, semanas do mês, plano/pagamento, histórico e notificações.

## Regras garantidas pelo banco

- `unique (subscription_id, week_key)` — no máximo 1 corte por semana por assinatura.
- `check (date between week_key and week_key + 6)` — a data sempre pertence à semana do corte. Passar para outra semana é feito por `moveCutToWeek`, que mantém 1 corte por semana.
- RLS ligado sem políticas — a API pública do Supabase (anon key) não acessa os dados; tudo passa pela API do app.

## Notificações (Web Push)

- Chaves VAPID geradas na primeira execução e guardadas na tabela `settings`.
- Requer HTTPS (a Vercel já fornece). No iPhone (iOS 16.4+) o cliente precisa adicionar o app à Tela de Início pelo Safari.
