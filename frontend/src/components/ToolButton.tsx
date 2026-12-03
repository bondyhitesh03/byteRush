import type { ButtonHTMLAttributes, ReactNode } from 'react';

// A quiet button in a Playground's tool row: an icon and a label. When the panel is narrow only the icon shows
// (the label stays as the tooltip and the accessible name), so the row never wraps into a jumble.
export default function ToolButton({ icon, label, title, ...rest }: { icon: ReactNode; label: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...rest} title={title ?? label} aria-label={label}>
      <span className="ti" aria-hidden="true">{icon}</span><span className="tl">{label}</span>
    </button>
  );
}
