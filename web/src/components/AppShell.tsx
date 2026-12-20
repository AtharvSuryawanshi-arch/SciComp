import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, ScrollRestoration, useLocation } from "react-router-dom";
import { useLogout, useSessionQuery } from "../auth/hooks";
import { siteConfig } from "../config";
import { useFocusTrap } from "../hooks/useFocusTrap";
import { nextThemePreference } from "../lib/theme";
import { useTheme } from "../theme/ThemeContext";
import { MatrixMark } from "./MatrixMark";
import { OfflineBanner } from "./OfflineBanner";
import styles from "./AppShell.module.css";

const THEME_LABEL: Record<string, string> = {
  system: "System",
  light: "Light",
  dark: "Dark",
};

function NavItem({
  to,
  number,
  label,
  end,
  onClick,
}: {
  to: string;
  number: string;
  label: string;
  end?: boolean;
  onClick?: () => void;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onClick}
      className={({ isActive }) =>
        `${styles.navLink} ${isActive ? styles.navLinkActive : ""}`
      }
    >
      {({ isActive }) => (
        <>
          <span className={`${styles.marker} ${isActive ? styles.markerActive : ""}`} aria-hidden="true" />
          <span className={styles.navNumber}>[{number}]</span>
          <span>{label}</span>
        </>
      )}
    </NavLink>
  );
}

function Navigation({ onNavigate }: { onNavigate?: () => void }) {
  const session = useSessionQuery();
  const user = session.data?.user ?? null;
  const logout = useLogout();
  const { preference, cycleTheme } = useTheme();
  const next = nextThemePreference(preference);

  return (
    <>
      <nav className={styles.nav} aria-label="Primary">
        <div className={styles.navGroup}>
          <NavItem to="/" number="01" label="Projects" end onClick={onNavigate} />
          <NavItem to="/about" number="02" label="About" onClick={onNavigate} />
        </div>
      </nav>
      <div className={styles.navBottom}>
        <NavItem to="/studio" number="03" label="Upload / Edit" onClick={onNavigate} />
        {user ? (
          <>
            <NavItem to="/account" number="04" label="Account" onClick={onNavigate} />
            <button
              type="button"
              className={styles.logoutButton}
              onClick={() => {
                onNavigate?.();
                logout.mutate();
              }}
              disabled={logout.isPending}
            >
              <span className={`${styles.marker}`} aria-hidden="true" />
              <span>{logout.isPending ? "Signing out…" : "Logout"}</span>
            </button>
          </>
        ) : (
          <NavItem to="/login" number="04" label="Sign in" onClick={onNavigate} />
        )}
        {user?.role === "admin" ? (
          <NavItem to="/admin" number="05" label="Admin" onClick={onNavigate} />
        ) : null}
        <button
          type="button"
          className={styles.themeButton}
          onClick={cycleTheme}
        >
          <span>Theme</span>
          <span>{THEME_LABEL[preference]}</span>
          <span className="sr-only">. Activate to switch to {THEME_LABEL[next]}.</span>
        </button>
      </div>
    </>
  );
}

export function AppShell() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const location = useLocation();

  useFocusTrap(drawerRef, drawerOpen, () => setDrawerOpen(false));

  useEffect(() => {
    if (!drawerOpen) {
      return;
    }
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, [drawerOpen]);

  // Close the drawer after navigation.
  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  return (
    <div className={styles.shell}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <ScrollRestoration />

      <aside className={styles.rail} aria-label="Site">
        <NavLink to="/" className={styles.brand} end>
          <MatrixMark />
          <span className={styles.brandText}>
            <span className={styles.brandName}>{siteConfig.name}</span>
            <span className={styles.brandSubtitle}>{siteConfig.subtitle}</span>
          </span>
        </NavLink>
        <Navigation />
      </aside>

      <header className={styles.mobileBar}>
        <NavLink to="/" className={styles.brand} end>
          <MatrixMark size={24} />
          <span className={styles.brandText}>
            <span className={styles.brandName}>{siteConfig.name}</span>
            <span className={styles.brandSubtitle}>{siteConfig.subtitle}</span>
          </span>
        </NavLink>
        <button
          ref={menuButtonRef}
          type="button"
          className={styles.menuButton}
          aria-expanded={drawerOpen}
          aria-controls="mobile-navigation"
          onClick={() => setDrawerOpen(true)}
        >
          <span className={styles.menuIcon} aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          Menu
        </button>
      </header>

      {drawerOpen ? (
        <>
          <div
            className={styles.drawerBackdrop}
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
          <div
            ref={drawerRef}
            id="mobile-navigation"
            className={styles.drawer}
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            tabIndex={-1}
          >
            <div className={styles.drawerHeader}>
              <NavLink to="/" className={styles.brand} end onClick={() => setDrawerOpen(false)}>
                <MatrixMark size={26} />
                <span className={styles.brandText}>
                  <span className={styles.brandName}>{siteConfig.name}</span>
                  <span className={styles.brandSubtitle}>{siteConfig.subtitle}</span>
                </span>
              </NavLink>
              <button
                type="button"
                className={styles.drawerClose}
                onClick={() => setDrawerOpen(false)}
                aria-label="Close navigation"
              >
                ✕
              </button>
            </div>
            <Navigation onNavigate={() => setDrawerOpen(false)} />
          </div>
        </>
      ) : null}

      <main id="main" className={styles.main} tabIndex={-1}>
        <div className={styles.content}>
          <OfflineBanner />
          <Outlet />
          <footer className={styles.footer}>
            <span>
              {siteConfig.name} · {siteConfig.subtitle}
            </span>
            <span>Public archive · Author-supplied documents</span>
          </footer>
        </div>
      </main>
    </div>
  );
}
