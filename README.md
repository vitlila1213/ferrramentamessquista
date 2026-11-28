# Barbearia Mesquita · Assinaturas

PWA para gerenciar o clube de assinatura da barbearia: cada cliente paga um valor mensal e corta **1 vez por semana**, em um dia fixo.

## Como rodar (local)

```powershell
npm install
npm run dev
```

- App: http://localhost:5173  (também aparece um endereço de rede para abrir no celular na mesma Wi-Fi)
- API: http://localhost:3001
- Banco local: `server/data/db.json` (criado automaticamente com dados de demonstração)
- Recriar os dados de demonstração (com o servidor parado): `npm run seed`

### Acessos de demonstração

| Perfil | Login | Senha |
|---|---|---|
| Administrador | admin@mesquita.com | admin123 |
| Colaborador | joao@mesquita.com | barbeiro123 |
| Cliente | carlos@email.com | 1234 |

Clientes novos cadastrados sem senha recebem a senha `1234`. O cliente pode entrar com o e-mail **ou** o telefone.

## O que cada perfil faz

**Administrador**
- Painel: faturamento recebido/pendente do mês, receita recorrente, assinantes por plano, frequência, gráfico dos últimos 6 meses, cortes de hoje e cortes sem baixa.
- Clientes: cadastro com plano, valor, dia fixo da semana, horário, barbeiro e serviço padrão; pausar/cancelar.
- Mês completo de cada cliente: as semanas do mês, o dia marcado, se já foi, faltas e status da mensalidade.
- Agenda: semana por dia ou inteira; registrar corte (serviço + produtos vendidos), falta, e **realocar o dia** — só dentro da mesma semana (seg–dom), garantindo 1 corte por semana.
- Catálogo: serviços, produtos (com estoque) e planos.
- Relatórios: por cliente — plano, valor, cortes no mês, quantos dias foi, faltas, frequência %, datas, produtos, pagamento. Exporta CSV (Excel) e imprime.
- Equipe e configurações (horário dos lembretes).

**Colaborador**: agenda (filtrada nele por padrão), clientes, registrar cortes/faltas e serviço.

**Cliente**: próximo corte, as semanas do mês com o que já fez, plano/pagamento, histórico e ativação das notificações.

## Notificações (Web Push)

- O servidor gera as chaves VAPID na primeira execução (`server/data/vapid.json`).
- A cada minuto verifica os cortes e envia:
  - **1 dia antes** (a partir das 19h, configurável);
  - **no dia do corte** (a partir das 8h, configurável, apenas antes do horário).
- Também avisa o cliente quando o admin remarca o corte.
- Funciona em `localhost` no Chrome/Edge. **No celular é preciso HTTPS** (ex.: deploy, ou um túnel como `cloudflared`/`ngrok`). No iPhone (iOS 16.4+) o cliente precisa adicionar o app à Tela de Início pelo Safari.

## Próximo passo: Supabase

Todo acesso a dados passa por `server/db.js` e `server/logic.js`. O arquivo `supabase/schema.sql` já tem as tabelas, as regras (1 corte por semana via `unique (subscription_id, week_key)`) e políticas RLS por perfil. A geração dos cortes/cobranças e os lembretes passam para uma Edge Function agendada.

## Estrutura

```
server/   API Express, regras de negócio, push e agendador
src/      React (páginas, componentes, PWA)
public/   manifest, service worker (sw.js) e ícones
supabase/ schema.sql para a migração
```
