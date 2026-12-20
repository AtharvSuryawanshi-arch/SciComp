import { useEffect, useState } from "react";
import styles from "./OfflineBanner.module.css";

export function OfflineBanner() {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));

  useEffect(() => {
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  if (online) {
    return null;
  }
  return (
    <div className={styles.banner} role="status">
      You are offline. Browsing cached pages may still work, but saving and publishing need a connection.
    </div>
  );
}

