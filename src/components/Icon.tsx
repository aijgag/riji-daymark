/**
 * 统一矢量线条图标（24 网格、2px 描边、圆角端点），与原型 v11 起的定版一致。
 * 用法：<Icon name="moon" />，颜色继承 currentColor。
 */
import type { ReactNode } from 'react';

const paths: Record<string, ReactNode> = {
  sun: (<><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>),
  bowl: (<><path d="M3 11h18a9 9 0 0 1-18 0Z" /><path d="M8 7c0-1.5 1-1.5 1-3M13 7c0-1.5 1-1.5 1-3" /></>),
  moon: <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />,
  plus: <path d="M12 5v14M5 12h14" />,
  dumbbell: <path d="M6.5 6.5v11M3.5 9v6M17.5 6.5v11M20.5 9v6M6.5 12h11" />,
  pulse: <path d="M22 12h-4l-3 9L9 3l-3 9H2" />,
  pen: <path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />,
  scale: (<><rect x="4" y="3" width="16" height="18" rx="3" /><path d="M9 7.5h6" /></>),
  steps: (<><path d="M7.5 3.5c1.9 0 3 1.9 3 4.2 0 1.7-.7 2.8-1.6 3.9-.7.9-1.9 1-2.7.2C5.2 11 4.6 9.6 4.8 7.6 5 5.3 6 3.5 7.5 3.5Z" /><path d="M5.6 14.6c.8-.3 1.7.1 2.1.9.3.7 0 1.5-.7 1.8-.8.3-1.7-.1-2-.9-.3-.7 0-1.5.6-1.8Z" /><path d="M16.5 10.5c1.9 0 3 1.9 3 4.2 0 1.7-.7 2.8-1.6 3.9-.7.9-1.9 1-2.7.2-1-.8-1.6-2.2-1.4-4.2.2-2.3 1.2-4.1 2.7-4.1Z" /><path d="M14.6 21.6c.8-.3 1.7.1 2.1.9.3.7 0 1.5-.7 1.8-.8.3-1.7-.1-2-.9-.3-.7 0-1.5.6-1.8Z" transform="translate(0 -3.4)" /></>),
  heart: <path d="M12 20.5S4 15.3 4 9.6A4.6 4.6 0 0 1 12 6a4.6 4.6 0 0 1 8 3.6c0 5.7-8 10.9-8 10.9Z" />,
  phone: (<><rect x="7" y="2" width="10" height="20" rx="2.5" /><path d="M12 18h.01" /></>),
  calendar: (<><rect x="3" y="5" width="18" height="16" rx="2.5" /><path d="M3 10h18M8 3v4M16 3v4" /></>),
  review: (<><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /><path d="M12 7v5l3 2" /></>),
  drop: <path d="M12 3c3.2 0 6 5.2 6 10a6 6 0 1 1-12 0c0-4.8 2.8-10 6-10Z" />,
  gear: (<><path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="12" r="2" /><circle cx="17" cy="17" r="2" /></>),
  search: (<><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></>),
  trash: (<><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" /></>),
};

export type IconName = keyof typeof paths;

export default function Icon({ name }: { name: IconName }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}
