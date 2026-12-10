import { useState } from 'react';
import { api, money } from '../api.js';
import { ErrorBox, Field, Icon, Loading, Modal, useLoad, useToast } from '../ui.jsx';
import { invalidateCatalog } from '../components/useCatalog.js';
import { matches, SearchInput } from '../components/Search.jsx';

const KINDS = {
  plans: {
    title: 'Planos de assinatura', single: 'plano',
    fields: [['name', 'Nome', 'text'], ['price', 'Valor mensal (R$)', 'number'], ['description', 'Descrição', 'text']],
    sub: (x) => `${x.description || ''}`, value: (x) => `${money(x.price)}/mês`,
  },
  services: {
    title: 'Serviços', single: 'serviço',
    fields: [
      ['name', 'Nome', 'text'],
      ['price', 'Valor quando o ADM faz (R$)', 'number'],
      ['priceCollaborator', 'Valor quando um colaborador faz (R$) — vazio = mesmo valor', 'number'],
      ['duration', 'Duração (min)', 'number'],
    ],
    sub: (x) => `${x.duration || 0} min${x.priceCollaborator != null && x.priceCollaborator !== x.price ? ` · colaborador ${money(x.priceCollaborator)}` : ''}`,
    value: (x) => (x.priceCollaborator != null && x.priceCollaborator !== x.price ? `ADM ${money(x.price)}` : money(x.price)),
  },
  products: {
    title: 'Produtos', single: 'produto',
    fields: [['name', 'Nome', 'text'], ['price', 'Preço (R$)', 'number'], ['stock', 'Estoque', 'number']],
    sub: (x) => `Estoque: ${x.stock ?? 0}`, value: (x) => money(x.price),
  },
};

function ItemForm({ kind, item, onClose, onSaved }) {
  const k = KINDS[kind];
  const toast = useToast();
  const [f, setF] = useState(() => Object.fromEntries(k.fields.map(([n]) => [n, item?.[n] ?? ''])));
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api(item ? `/${kind}/${item.id}` : `/${kind}`, { method: item ? 'PUT' : 'POST', body: f });
      invalidateCatalog();
      toast('Salvo ✔');
      onSaved();
    } catch (err) { toast(err.message, 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title={`${item ? 'Editar' : 'Novo'} ${k.single}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" form="item-form" disabled={busy}>Salvar</button></>}>
      <form id="item-form" className="stack" onSubmit={submit}>
        {k.fields.map(([n, label, type]) => (
          <Field key={n} label={label}>
            <input className="input" type={type} step={type === 'number' ? '0.01' : undefined} value={f[n] ?? ''} onChange={(e) => setF({ ...f, [n]: e.target.value })} required={n === 'name'} />
          </Field>
        ))}
      </form>
    </Modal>
  );
}

export default function Catalog() {
  const [kind, setKind] = useState('services');
  const toast = useToast();
  const { data, loading, error, reload } = useLoad(() => api(`/${kind}`), [kind]);
  const [edit, setEdit] = useState(null);
  const [query, setQuery] = useState('');
  const k = KINDS[kind];

  const toggle = async (x) => {
    try {
      await api(`/${kind}/${x.id}`, { method: 'PUT', body: { active: !x.active } });
      invalidateCatalog();
      toast(x.active ? 'Desativado' : 'Reativado');
      reload();
    } catch (e) { toast(e.message, 'error'); }
  };

  const list = (data || []).filter((x) => matches(query, x.name, x.description)).sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Catálogo</h1>
          <div className="sub">Planos, serviços e produtos usados nos agendamentos</div>
        </div>
        <button className="btn primary" onClick={() => setEdit({})}><Icon name="plus" />Novo {k.single}</button>
      </div>
      <div className="tabs">
        <button className={kind === 'services' ? 'active' : ''} onClick={() => setKind('services')}>Serviços</button>
        <button className={kind === 'products' ? 'active' : ''} onClick={() => setKind('products')}>Produtos</button>
        <button className={kind === 'plans' ? 'active' : ''} onClick={() => setKind('plans')}>Planos</button>
      </div>
      <SearchInput value={query} onChange={setQuery} placeholder={`Pesquisar em ${k.title.toLowerCase()}`} />
      {error && <ErrorBox error={error} />}
      {loading && !data ? <Loading /> : (
        <div className="card pad-0">
          <div className="list">
            {list.length === 0 && <div className="empty">{query ? `Nada encontrado para “${query}”.` : 'Nenhum item cadastrado.'}</div>}
            {list.map((x) => (
              <div key={x.id} className="list-item" style={{ opacity: x.active ? 1 : 0.5 }}>
                <div className="grow">
                  <div style={{ fontWeight: 600 }}>{x.name} {!x.active && <span className="badge">Inativo</span>}</div>
                  <div className="tiny muted ellipsis">{k.sub(x)}</div>
                </div>
                <span className="num" style={{ fontWeight: 600 }}>{k.value(x)}</span>
                <button className="btn ghost icon sm" onClick={() => setEdit(x)} aria-label="Editar"><Icon name="edit" /></button>
                <button className="btn sm" onClick={() => toggle(x)}>{x.active ? 'Desativar' : 'Ativar'}</button>
              </div>
            ))}
          </div>
        </div>
      )}
      {edit && <ItemForm kind={kind} item={edit.id ? edit : null} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
}
