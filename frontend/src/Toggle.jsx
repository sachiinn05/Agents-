export default function Toggle({ on, busy, onChange, label }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={busy} className={`toggle ${on ? 'on' : ''}`} onClick={onChange}>
      <span className="knob" />
    </button>
  );
}
