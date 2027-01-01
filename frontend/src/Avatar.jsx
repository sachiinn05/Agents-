import { Phone } from 'lucide-react';

// Initials when we know the name, a phone when we only have the number.
export default function Avatar({ name }) {
  const initials = (name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  return <span className="avatar" aria-hidden="true">{initials || <Phone size={16} strokeWidth={1.75} />}</span>;
}
