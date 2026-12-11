import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth, ROLE_LABEL } from '../auth.jsx';
import { Avatar, ErrorBox, Field, Icon, Loading, Modal, PasswordInput, useLoad, useToast } from '../ui.jsx';
import { invalidateCatalog } from '../components/useCatalog.js';
import { matches, SearchInput } from '../components/Search.jsx';

function MemberForm({ member, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({
    name: member?.name || '', email: member?.email || '', phone: member?.phone || '', password: '',
    role: member?.role || 'collaborator', commissionPercent: member?.commissionPercent ?? '',
  });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    try {
      await api(member ? `/team/${member.id}` : '/team', { method: member ? 'PUT' : 'POST', body: { ...f, password: f.password || undefined } });
      invalidateCatalog();
      toast('Salvo ✔');
      onSaved();
    } catch (err) { toast(err.message, 'error'); }
  };
  return (
    <Modal title={member ? 'Editar membro' : 'Novo colaborador'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" form="member-form">Salvar</button></>}>
      <form id="member-form" className="form-grid" onSubmit={submit}>
        <Field label="Nome" full><input className="input" value={f.name} onChange={set('name')} required /></Field>
        <Field label="E-mail (login)"><input className="input" type="email" value={f.email} onChange={set('email')} required /></Field>
        <Field label="Telefone"><input className="input" value={f.phone} onChange={set('phone')} /></Field>
        <Field label={member ? 'Nova senha (opcional)' : 'Senha'}><PasswordInput value={f.password} onChange={(password) => setF({ ...f, password })} required={!member} /></Field>
        <Field label="Acesso">
          <select className="input" value={f.role} onChange={set('role')}>
            <option value="collaborator">Colaborador (barbeiro)</option>
            <option value="admin">Administrador</option>
          </select>
        </Field>
        <Field label="Comissão (%)">
          <div style={{ position: 'relative' }}>
            <input
              className="input"
              type="number"
              inputMode="decimal"
              min="0"
              max="100"
              step="0.5"
              placeholder="Ex.: 40"
              value={f.commissionPercent}
              onChange={set('commissionPercent')}
              style={{ paddingRight: 34 }}
            />
            <span className="muted" style={{ position: 'absolute', right: 13, top: 12 }}>%</span>
          </div>
        </Field>
        <p className="tiny muted full">Percentual que o barbeiro recebe sobre os serviços que ele faz. Só o administrador vê este campo.</p>
      </form>
    </Modal>
  );
}

export default function Team() {
  const { user } = useAuth();
  const toast = useToast();
  const { data, loading, error, reload } = useLoad(() => api('/team'), []);
  const [edit, setEdit] = useState(null);
  const [query, setQuery] = useState('');
  const list = (data || []).filter((m) => matches(query, m.name, m.email, m.phone, ROLE_LABEL[m.role]));

  const toggle = async (m) => {
    try {
      await api(`/team/${m.id}`, { method: 'PUT', body: { active: m.active === false } });
      invalidateCatalog();
      reload();
    } catch (e) { toast(e.message, 'error'); }
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Equipe</h1>
          <div className="sub">Administradores e colaboradores com acesso ao sistema</div>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <Link to="/equipe/todos" className="btn"><Icon name="users" />Clientes de todos juntos</Link>
          <button className="btn primary" onClick={() => setEdit({})}><Icon name="plus" />Novo colaborador</button>
        </div>
      </div>
      <div className="alert blue small">
        <b>Colaborador</b> vê só a própria agenda, sem valores, e registra os cortes (serviço e produtos). <b>Administrador</b> também remarca, cadastra clientes, catálogo, pagamentos, comissões e vê os relatórios.
      </div>
      <SearchInput value={query} onChange={setQuery} placeholder="Pesquisar nome, e-mail ou telefone" />
      {error && <ErrorBox error={error} />}
      {loading && !data ? <Loading /> : (
        <div className="card pad-0">
          <div className="list">
            {list.length === 0 && <div className="empty">Ninguém encontrado para “{query}”.</div>}
            {list.map((m) => (
              <div key={m.id} className="list-item" style={{ opacity: m.active === false ? 0.5 : 1 }}>
                <Link to={`/equipe/${m.id}`} className="row grow" style={{ gap: 12, minWidth: 0 }} title="Ver clientes e dias deste colaborador">
                  <Avatar name={m.name} />
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div className="ellipsis" style={{ fontWeight: 600 }}>{m.name}{m.id === user.id && ' (você)'}</div>
                    <div className="tiny muted ellipsis">{m.email} · {ROLE_LABEL[m.role]}</div>
                    <div className="tiny gold">Ver clientes e dias ›</div>
                  </div>
                </Link>
                {m.commissionPercent != null && (
                  <span className="badge gold" title="Comissão">{String(m.commissionPercent).replace('.', ',')}%</span>
                )}
                <button className="btn ghost icon sm" onClick={() => setEdit(m)} aria-label="Editar"><Icon name="edit" /></button>
                {m.id !== user.id && <button className="btn sm" onClick={() => toggle(m)}>{m.active === false ? 'Ativar' : 'Desativar'}</button>}
              </div>
            ))}
          </div>
        </div>
      )}
      {edit && <MemberForm member={edit.id ? edit : null} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
}
