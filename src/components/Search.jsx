import { Icon } from '../ui.jsx';
import { useCatalog } from './useCatalog.js';

const norm = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const digits = (s) => String(s ?? '').replace(/\D/g, '');

/**
 * Pesquisa sem diferenciar acento nem maiúscula. Todas as palavras digitadas precisam aparecer
 * em algum dos campos; números (3 ou mais) também procuram em telefone formatado.
 */
export function matches(query, ...fields) {
  const q = norm(query).trim();
  if (!q) return true;
  const text = norm(fields.filter(Boolean).join(' '));
  if (q.split(/\s+/).every((word) => text.includes(word))) return true;
  const onlyPhoneChars = /^[\d\s()+-]+$/.test(q);
  return onlyPhoneChars && digits(q).length >= 3 && fields.some((f) => digits(f).includes(digits(q)));
}

/** Campo de pesquisa com lupa e botão de limpar. */
export function SearchInput({ value, onChange, placeholder = 'Pesquisar' }) {
  return (
    <div className="search no-print">
      <Icon name="search" size={18} />
      <input
        className="input"
        type="text"
        inputMode="search"
        enterKeyHint="search"
        placeholder={placeholder}
        aria-label={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') onChange(''); }}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
      />
      {value && (
        <button type="button" className="btn ghost icon sm" onClick={() => onChange('')} aria-label="Limpar pesquisa"><Icon name="x" size={16} /></button>
      )}
    </div>
  );
}

/** Filtro por colaborador (inclui quem está inativo, para consultar meses anteriores). */
export function BarberSelect({ value, onChange }) {
  const { team } = useCatalog();
  return (
    <select className="input barber-select" aria-label="Filtrar por colaborador" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Todos os colaboradores</option>
      {team.map((b) => <option key={b.id} value={b.id}>{b.name.trim()}{b.active === false ? ' (inativo)' : ''}</option>)}
    </select>
  );
}
