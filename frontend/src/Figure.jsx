import { lazy, Suspense } from 'react';

// Decorative line drawings that answer the pointer. Loaded after the page; if loading fails the space stays empty.
const figure = (name) => lazy(() => import('./figures.js').then((m) => ({ default: m[name] })).catch(() => ({ default: () => null })));
const FIGURES = {
  unplugged: figure('Plug'), // no assistant connected yet
  calls: figure('Basket'),
  leads: figure('Drawer'),
  bookings: figure('Rail'),
  nomatch: figure('Loupe'),
};

export default function Figure({ name }) {
  const Drawing = FIGURES[name];
  return <div className="figure" aria-hidden="true"><Suspense fallback={null}><Drawing theme="light" /></Suspense></div>;
}
