import { useEffect, useState } from 'react';
import { nativeApp } from '../native';

/** Neueste APK im Repository (fremde Adresse → öffnet auch in älteren App-Versionen den Browser) */
const APK_URL =
  'https://github.com/lifeoptimist/zeitraffer/raw/ccr-5004407d-axzq2n/web/public/app/dresden-live.apk';
const KEY = 'dl.update.dismissed';

interface AppInfo {
  versionCode: number;
  versionName: string;
}

/** Hinweis in der Android-App, wenn eine neuere APK bereitsteht */
export function UpdateHint() {
  const [info, setInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    if (!nativeApp) return;
    // Versionen vor 2.1 kennen appVersion() noch nicht
    let installed = 2;
    try {
      installed = nativeApp.appVersion?.() ?? 2;
    } catch {
      /* alte App */
    }
    const ctrl = new AbortController();
    fetch(`${import.meta.env.BASE_URL}app/app.json`, { cache: 'no-cache', signal: ctrl.signal })
      .then((r) => (r.ok ? (r.json() as Promise<AppInfo>) : null))
      .then((a) => {
        if (!a || a.versionCode <= installed) return;
        let dismissed = 0;
        try {
          dismissed = Number(localStorage.getItem(KEY)) || 0;
        } catch {
          /* kein Speicher */
        }
        if (dismissed < a.versionCode) setInfo(a);
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, []);

  if (!info) return null;
  const dismiss = () => {
    try {
      localStorage.setItem(KEY, String(info.versionCode));
    } catch {
      /* kein Speicher */
    }
    setInfo(null);
  };
  return (
    <div className="banner info update-hint" role="status">
      <span>Neue App-Version {info.versionName} verfügbar.</span>
      <a
        className="link"
        href={APK_URL}
        target="_blank"
        rel="noreferrer"
        onClick={(e) => {
          if (nativeApp?.openExternal) {
            e.preventDefault();
            nativeApp.openExternal(APK_URL);
          }
          dismiss();
        }}
      >
        Laden
      </a>
      <button type="button" className="link" onClick={dismiss}>
        Später
      </button>
    </div>
  );
}
