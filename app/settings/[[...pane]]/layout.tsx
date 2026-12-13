import type { ReactNode } from 'react';
import { settingsStaticPaths } from '@/lib/settings/static-panes';

// Every pane is prerendered once and served from the CDN instead of rendered
// per open. See lib/settings/static-panes.ts.
export function generateStaticParams() {
  return settingsStaticPaths().map((pane) => ({ pane }));
}

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return children;
}
