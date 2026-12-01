import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import type { Me } from '@contracts/api-types';
import { LogoMark } from '../components/ui/Logo';
import { useMe } from '../modules/auth/auth.api';
import { WEB_ROLES } from './nav';

// Who goes where (the server enforces the same rules on every request):
//   not logged in ............ /login
//   TransitPro team .......... /admin
//   driver, courier, customer  /mobile-only (they use the mobile app)
//   owner, agency not verified  the dashboard in SETUP MODE (isSetup): documents, branches, payout account
//   agency suspended ......... /pending (blocked, with the reason)
//   everyone else ............ the agency dashboard

// Setup mode: the agency is not verified yet, its owner prepares it. Nothing is public and nothing can be sold:
// the server refuses every other agency action (agencyIdOf).
export const isSetup = (me: Me): boolean =>
  me.role === 'AGENCY_OWNER' && (me.agency?.status === 'PENDING' || me.agency?.status === 'REJECTED');

export function homeFor(me: Me): string {
  if (me.role === 'PLATFORM_ADMIN') return '/admin';
  if (!WEB_ROLES.includes(me.role)) return '/mobile-only';
  if (me.agency?.status !== 'APPROVED' && !isSetup(me)) return '/pending';
  return '/';
}

// First load: a short branded splash while we ask the server who is logged in. Before that answer we do not
// know the role, so we cannot draw the right menu: no fake sidebar. Skeletons are only used inside pages.
export function AppSkeleton() {
  return (
    <div role="status" aria-label="Loading TransitPro" className="tp-fade flex min-h-screen flex-col items-center justify-center gap-5 bg-canvas">
      <span className="tp-splash-mark">
        <LogoMark size={64} />
      </span>
      <span className="text-[22px] font-extrabold tracking-[-0.4px] text-ink">
        Transit<span className="text-primary">Pro</span>
      </span>
      <span aria-hidden="true" className="flex gap-1.5">
        {[0, 1, 2].map((i) => (
          <span key={i} className="tp-splash-dot h-2 w-2 rounded-full bg-primary" style={{ animationDelay: `${i * 160}ms` }} />
        ))}
      </span>
    </div>
  );
}

// Pages only for logged-in users of a given area. `area` decides where a wrong user is sent.
export function RequireUser({ area, children }: { area: 'agency' | 'admin' | 'pending' | 'mobile-only'; children: (me: Me) => ReactNode }) {
  const { data: me, isPending } = useMe();
  const location = useLocation();
  if (isPending) return <AppSkeleton />;
  if (!me) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;

  const home = homeFor(me);
  const allowed =
    (area === 'admin' && home === '/admin') ||
    (area === 'agency' && home === '/') ||
    (area === 'pending' && home === '/pending') ||
    (area === 'mobile-only' && home === '/mobile-only');
  if (!allowed) return <Navigate to={home} replace />;
  return <>{children(me)}</>;
}

// Login, sign-up, forgot password: a logged-in user goes back to their home
export function PublicOnly({ children }: { children: ReactNode }) {
  const { data: me, isPending } = useMe();
  const location = useLocation();
  if (isPending) return <AppSkeleton />;
  if (me) {
    const from = (location.state as { from?: string } | null)?.from;
    const home = homeFor(me);
    return <Navigate to={from && home === '/' ? from : home} replace />;
  }
  return <>{children}</>;
}
