import { ChevronLeft, ChevronRight } from 'lucide-react';

export default function Chevron({ right = false }) {
  const Icon = right ? ChevronRight : ChevronLeft;
  return <Icon className="chevron" size={16} strokeWidth={2} aria-hidden="true" />;
}
