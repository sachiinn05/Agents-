import { dayLabel } from './lib.js';

// 44px is the room for the count above and the date below each bar.
// Calls per day, oldest first. `days` is [{ iso, count }]; the last one is today.
export default function CallChart({ days }) {
  const max = Math.max(1, ...days.map((d) => d.count));
  const total = days.reduce((n, d) => n + d.count, 0);
  return (
    <div className="chart" role="img" aria-label={`${total} calls in the last ${days.length} days, ${days.at(-1).count} today`}>
      {days.map((d, i) => (
        <div key={d.iso} className={`day ${i === days.length - 1 ? 'now' : ''}`} title={`${dayLabel(d.iso)}: ${d.count} ${d.count === 1 ? 'call' : 'calls'}`}>
          <span className="count">{d.count || ''}</span>
          <i style={{ height: `calc((100% - 44px) * ${d.count / max})` }} />
          <small>{i === days.length - 1 ? 'Today' : Number(d.iso.slice(8))}</small>
        </div>
      ))}
    </div>
  );
}
