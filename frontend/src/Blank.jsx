import Figure from './Figure.jsx';

// Empty state: a drawing, what is missing, and what to do about it.
export default function Blank({ figure, title, children }) {
  return <div className="blank"><Figure name={figure} /><h2>{title}</h2>{children}</div>;
}
