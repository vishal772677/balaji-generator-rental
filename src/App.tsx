import { useCallback, useEffect, useState } from 'react';
import { ClientPage } from './components/ClientPage';
import { OwnerPortal } from './components/OwnerPortal';

type AppRoute = 'client' | 'owner';

function resolveRoute(pathname: string): AppRoute {
  return pathname.startsWith('/owner') ? 'owner' : 'client';
}

export default function App() {
  const [route, setRoute] = useState<AppRoute>(() => resolveRoute(window.location.pathname));
  // Owner session token stays strictly in React memory (never persisted in localStorage/sessionStorage)
  const [ownerToken, setOwnerToken] = useState<string | null>(null);

  useEffect(() => {
    const handlePopState = () => {
      setRoute(resolveRoute(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigateTo = useCallback((nextRoute: AppRoute) => {
    const nextPath = nextRoute === 'owner' ? '/owner' : '/';
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setRoute(nextRoute);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  if (route === 'owner') {
    return (
      <OwnerPortal
        ownerToken={ownerToken}
        onSetOwnerToken={setOwnerToken}
        onGoToClientSite={() => navigateTo('client')}
      />
    );
  }

  return <ClientPage onOpenOwnerPortal={() => navigateTo('owner')} />;
}
