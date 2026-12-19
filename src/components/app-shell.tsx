import { NavLink } from './nav-link';
import { NavMore } from './nav-more';
import { ToastProvider } from './toaster';
import { NavigationCountsProvider } from './navigation-counts';
import { ShellFrame } from './shell-frame';

/**
 * Desktop rail lists every item in this order. On phones the bottom bar shows
 * the items with `phone: 'bar'` and the rest sit under "More" (CS-097).
 */
export const PRIMARY_NAV = [
  { href: '/', label: 'Next up', phone: 'bar' },
  { href: '/review', label: 'Posts', phone: 'bar' },
  { href: '/schedule', label: 'Calendar', phone: 'bar' },
  { href: '/backlog', label: 'Backlog', phone: 'more' },
  { href: '/published', label: 'Published', phone: 'more' },
  { href: '/reconcile', label: 'Fix issues', phone: 'more' },
  { href: '/replies', label: 'Replies', phone: 'bar' },
] as const;

export type AppShellProps = {
  children: React.ReactNode;
  accountSlot?: React.ReactNode;
  statusSlot?: React.ReactNode;
};

/** Counts stay inside navigation, outside streamed page/editor boundaries. */
export function AppShell({ children, accountSlot, statusSlot }: AppShellProps) {
  return <ToastProvider>
    <a href="#main" className="sr-only z-50 rounded-md bg-primary px-4 py-2 font-semibold text-white focus:not-sr-only focus:fixed focus:top-2 focus:left-2">Skip to main content</a>
    <ShellFrame accountSlot={accountSlot} statusSlot={statusSlot} navigation={
      <nav aria-label="Primary" className="studio-nav">
        <NavigationCountsProvider>
          <ul className="studio-nav-list">
            {PRIMARY_NAV.map((item) => <li key={item.href} className={item.phone === 'more' ? 'studio-secondary-nav' : ''}>
              <NavLink href={item.href}>{item.label}</NavLink>
            </li>)}
            <li className="studio-more"><NavMore items={PRIMARY_NAV.filter((item) => item.phone === 'more')} /></li>
          </ul>
        </NavigationCountsProvider>
      </nav>
    }>{children}</ShellFrame>
  </ToastProvider>;
}
