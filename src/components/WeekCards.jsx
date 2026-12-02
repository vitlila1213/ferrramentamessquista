import { apptStatus, dm, STATUS, wdShort } from '../api.js';
import { Icon } from '../ui.jsx';

/** Grade com as semanas do mês: dia marcado e se o cliente já foi. */
export default function WeekCards({ weeks, onOpen }) {
  return (
    <div className="weeks">
      {weeks.map((w, i) => {
        const a = w.appointment;
        const st = a ? STATUS[apptStatus(a)] : null;
        const Tag = onOpen && a ? 'button' : 'div';
        return (
          <Tag key={w.weekKey} className={`week ${w.isCurrent ? 'current' : ''}`} onClick={onOpen && a ? () => onOpen(a) : undefined}>
            <div className="row between">
              <span className="wk">Semana {i + 1}{w.isCurrent ? ' · atual' : ''}</span>
              {st && <span className={`badge ${st.cls}`}>{st.label}</span>}
            </div>
            <span className="tiny faint">{dm(w.weekKey)} – {dm(w.weekEnd)}</span>
            {a ? (
              <>
                <span className="day">{wdShort(a.date)}, {dm(a.date)} · {a.time}</span>
                {a.pkg && (
                  <span className={`tiny ${a.pkg.pos === 1 && a.pkg.no > 1 ? 'gold' : 'muted'}`} style={{ fontWeight: 600 }}>
                    Pacote {a.pkg.no} · corte {a.pkg.pos} de {a.pkg.size}{a.pkg.pos === 1 && a.pkg.no > 1 ? ' · renovação' : ''}
                  </span>
                )}
                <span className="tiny muted ellipsis">
                  <Icon name="scissors" size={12} /> {a.serviceName || 'Serviço a definir'}{a.barberName ? ` · ${a.barberName}` : ''}
                </span>
              </>
            ) : (
              <span className="small faint">Sem corte nesta semana</span>
            )}
          </Tag>
        );
      })}
    </div>
  );
}
