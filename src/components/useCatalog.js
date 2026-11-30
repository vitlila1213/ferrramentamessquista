import { useEffect, useState } from 'react';
import { api } from '../api.js';

let cache = null;
let pending = null;

export function invalidateCatalog() {
  cache = null;
}

async function fetchCatalog() {
  const [services, products, plans, team, settings] = await Promise.all([
    api('/services'), api('/products'), api('/plans'), api('/team').catch(() => []), api('/settings').catch(() => ({})),
  ]);
  return {
    services, products, plans, team,
    barbers: team.filter((u) => u.active !== false),
    closedWeekdays: settings.closedWeekdays || [0],
  };
}

const EMPTY = { services: [], products: [], plans: [], team: [], barbers: [], closedWeekdays: [0] };

/** Serviços, produtos, planos, equipe e dias fechados (com cache simples em memória). */
export function useCatalog() {
  const [data, setData] = useState(cache);
  useEffect(() => {
    if (cache) return;
    pending = pending || fetchCatalog().finally(() => { pending = null; });
    pending.then((d) => { cache = d; setData(d); }).catch(() => {});
  }, []);
  return data || EMPTY;
}
