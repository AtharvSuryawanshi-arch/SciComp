import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useSessionQuery } from "../auth/hooks";
import { ErrorState } from "./ErrorState";

export function RequireAuth({ children }: { children: ReactNode }) {
  const session = useSessionQuery();
  const location = useLocation();

  if (session.isLoading) {
    return (
      <p role="status" aria-busy="true">
        Checking your session…
      </p>
    );
  }
  if (session.isError) {
    return <ErrorState error={session.error} onRetry={() => session.refetch()} />;
  }
  if (!session.data?.user) {
    const next = `${location.pathname}${location.search}`;
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }
  return <>{children}</>;
}

export function RequireAdmin({ children }: { children: ReactNode }) {
  const session = useSessionQuery();

  if (session.isLoading) {
    return (
      <p role="status" aria-busy="true">
        Checking your permissions…
      </p>
    );
  }
  if (session.isError) {
    return <ErrorState error={session.error} onRetry={() => session.refetch()} />;
  }
  if (session.data?.user?.role !== "admin") {
    return (
      <div>
        <h1>Forbidden</h1>
        <p>You do not have permission to view the moderation console.</p>
      </div>
    );
  }
  return <>{children}</>;
}

