import { apptStatus, dm, STATUS, wdShort } from '../api.js';
import { Icon } from '../ui.jsx';

/** Grade com as semanas do mês: dia marcado e se o cliente já foi. */
export default function WeekCards({ weeks, onOpen, canLaunch, onLaunch }) {
  return (
    <div className="weeks">
      {weeks.map((w) => {
        const a = w.appointment;
        const st = a ? STATUS[apptStatus(a)] : null;
        const launch = !a && !!canLaunch?.(w); // semana livre: dá para lançar um corte já feito
        const Tag = (onOpen && a) || launch ? 'button' : 'div';
        return (
          <Tag key={a?.id || w.weekKey} className={`week ${w.isCurrent ? 'current' : ''}`} onClick={launch ? () => onLaunch(w) : onOpen && a ? () => onOpen(a) : undefined}>
            <div className="row between">
              <span className="wk">Semana {w.n}{w.isCurrent ? ' · atual' : ''}</span>
              {st && <span className={`badge ${st.cls}`}>{st.label}</span>}
            </div>
            <span className="tiny faint">{dm(w.weekKey)} – {dm(w.weekEnd)}</span>
            {a ? (
              <>
                <span className="day">{wdShort(a.date)}, {dm(a.date)} · {a.time}</span>
                {a.guestName && <span className="tiny gold" style={{ fontWeight: 600 }}>Para {a.guestName}{a.guestRelation ? ` · ${a.guestRelation}` : ''}</span>}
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
              <span className="small faint">{w.traded ? 'Corte usado com um convidado' : w.skipped ? 'Avisou que não vinha · não conta falta' : 'Sem corte nesta semana'}</span>
            )}
            {launch && <span className="small gold" style={{ fontWeight: 600 }}><Icon name="plus" size={12} /> Lançar corte</span>}
          </Tag>
        );
      })}
    </div>
  );
}
