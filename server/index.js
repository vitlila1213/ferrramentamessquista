// Servidor local de desenvolvimento (na Vercel quem roda é api/index.js).
import app from './app.js';
import { runReminders } from './push.js';

const PORT = Number(process.env.API_PORT || 3001);

app.listen(PORT, () => {
  console.log(`API Barbearia Mesquita rodando em http://localhost:${PORT}`);
  // Localmente verifica os lembretes a cada minuto (em produção: cron).
  const tick = () => runReminders().catch((e) => console.error('[push] lembretes:', e.message));
  setTimeout(tick, 3000);
  setInterval(tick, 60 * 1000);
});
