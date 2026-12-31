/**
 * 睡眠 / 步数共用的天数图表：柱状 / 曲线可切换，每根柱（每个点）可点选，
 * 平均虚线 + 图表上方独立标注行。缺失日为 null：显示空缺，不补假数；
 * 平均只按有数据的日子算。
 */
interface Props {
  /** 与 labels 等长，null = 当天无数据 */
  values: (number | null)[];
  labels: string[];
  color: string;
  sel: number;
  type: 'bar' | 'line';
  onPick: (i: number) => void;
  fmtAvg: (avg: number) => string;
}

export default function DayChart({ values, labels, color, sel, type, onPick, fmtAvg }: Props) {
  const present = values.filter((v): v is number => v != null);
  const max = present.length ? Math.max(...present) : 0;
  const avg = present.length ? present.reduce((a, b) => a + b, 0) / present.length : null;
  const many = values.length > 7;
  const lab = (i: number) =>
    many ? (i === 0 || i === values.length - 1 ? labels[i] : '') : labels[i];

  const avgLabel = (
    <div className="avglabel"><i />平均 {avg == null ? '—' : fmtAvg(avg)}</div>
  );

  if (!present.length) {
    return <>{avgLabel}<div className="emptyline">未记录</div></>;
  }

  if (type === 'bar') {
    return (
      <>
        {avgLabel}
        <div className="chartwrap">
          <div className="daychart" style={{ gap: many ? '2px' : '8px' }}>
            {values.map((v, i) => (
              <button key={i} className={i === sel ? 'on' : ''} onClick={() => onPick(i)}
                aria-label={labels[i]}>
                {v == null
                  ? <i className="gap" style={{ height: '3px', width: many ? '100%' : '72%' }} />
                  : <i style={{
                      height: Math.max(3, Math.round((v / max) * 72)) + 'px',
                      background: color,
                      width: many ? '100%' : '72%',
                    }} />}
                {!many && <span>{lab(i)}</span>}
              </button>
            ))}
          </div>
          {many && (
            <div className="chartaxis"><span>{labels[0]}</span><span>{labels[labels.length - 1]}</span></div>
          )}
          {avg != null && (
            <div className="avgline"
              style={{ bottom: Math.round((avg / max) * 72) + (many ? 24 : 19) + 'px' }} />
          )}
        </div>
      </>
    );
  }

  const W = 400, H = 86, P = 16;
  const n = values.length;
  const x = (j: number) => P + (j * (W - 2 * P)) / Math.max(1, n - 1);
  const y = (v: number) => H - 8 - (v / max) * (H - 24);
  // 缺失日断线：按连续有数据的片段画折线
  const segments: string[] = [];
  let cur: string[] = [];
  values.forEach((v, j) => {
    if (v == null) { if (cur.length) segments.push(cur.join(' ')); cur = []; }
    else cur.push(`${x(j)},${y(v)}`);
  });
  if (cur.length) segments.push(cur.join(' '));

  return (
    <>
      {avgLabel}
      <div className="dayline">
        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', display: 'block' }}>
          {avg != null && (
            <line x1={P} x2={W - P} y1={y(avg)} y2={y(avg)} stroke="#b8ab8f"
              strokeWidth="1.5" strokeDasharray="5 4" />
          )}
          {segments.map((pts, i) => (
            <polyline key={i} points={pts} fill="none" stroke={color}
              strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
          ))}
          {values.map((v, j) => v == null ? null : (
            <circle key={j} cx={x(j)} cy={y(v)} r={j === sel ? 6 : 3} fill={color}
              opacity={j === sel ? 1 : 0.45} style={{ cursor: 'pointer' }}
              onClick={() => onPick(j)} />
          ))}
        </svg>
        <div className="pts">
          {values.map((_, i) => (
            <button key={i} className={i === sel ? 'on' : ''} onClick={() => onPick(i)}
              aria-label={labels[i]}>{lab(i)}</button>
          ))}
        </div>
      </div>
    </>
  );
}
