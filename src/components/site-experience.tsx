'use client';
import { useCallback, useEffect, useState } from 'react';

type Theme = { bg:string;panel:string;line:string;text:string;muted:string;accent:string;red:string;gold:string;radius:number;fontScale:number };
type Notice = { id:string;title:string;body:string;variant:'glow'|'glass'|'terminal'|'minimal';displayMode:'banner'|'toast'|'modal';audience:string;ctaText?:string;ctaUrl?:string;active:boolean };
type LiveControl = { maintenanceMode:boolean; maintenanceMessage:string; featureFlags:Record<string,boolean> };
const initialTheme: Theme = { bg:'#0a0c0e',panel:'#12151a',line:'#1e232b',text:'#e8edf2',muted:'#8a9790',accent:'#c8fa53',red:'#ff6d74',gold:'#ffd166',radius:12,fontScale:1 };

export default function SiteExperience() {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [banner, setBanner] = useState<Notice[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [liveControl, setLiveControl] = useState<LiveControl>({maintenanceMode:false,maintenanceMessage:'',featureFlags:{}});

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/site-config', { cache: 'no-store' });
      if (!response.ok) return;
      const data = await response.json();
      const next = { ...initialTheme, ...(data.theme || {}) } as Theme;
      const root = document.documentElement;
      const props: Record<string,string> = {
        '--bg':next.bg, '--panel':next.panel, '--line':next.line, '--text':next.text,
        '--mut':next.muted, '--lime':next.accent, '--red':next.red, '--gold':next.gold,
        '--global-radius':`${next.radius}px`, '--global-font-scale':String(next.fontScale),
      };
      Object.entries(props).forEach(([key,value]) => root.style.setProperty(key,value));
      const active: Notice[] = Array.isArray(data.announcements) ? data.announcements : [];
      setBanner(active.filter(item => item.displayMode === 'banner' && !dismissed.includes(item.id)));
      const live = data.liveControl as LiveControl | undefined;
      if (live) { setLiveControl(live); root.dataset.siteMaintenance = live.maintenanceMode ? 'true' : 'false'; Object.entries(live.featureFlags || {}).forEach(([key,value]) => root.dataset[`feature${key[0].toUpperCase()}${key.slice(1)}`] = value ? 'on' : 'off'); }
      setNotice(active.find(item => item.displayMode !== 'banner' && !dismissed.includes(item.id)) || null);
    } catch { /* The website retains its built-in theme if the config service is unavailable. */ }
  }, [dismissed]);

  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem('pulsepit-dismissed-notices') || '[]');
      setDismissed(Array.isArray(stored) ? stored.filter((item: unknown) => typeof item === 'string').slice(-100) : []);
    } catch { setDismissed([]); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const timer = window.setInterval(() => { void load(); }, 60000);
    return () => window.clearInterval(timer);
  }, [load]);
  useEffect(() => {
    try { localStorage.setItem('pulsepit-dismissed-notices', JSON.stringify(dismissed.slice(-100))); } catch { /* storage may be disabled */ }
  }, [dismissed]);

  function dismiss(id:string) {
    setDismissed(old => old.includes(id) ? old : [...old,id]);
    setBanner(old => old.filter(item => item.id !== id));
    setNotice(old => old?.id === id ? null : old);
  }

  return <>
    {liveControl.maintenanceMode && <div className="site-maintenance-banner" role="status"><span className="maintenance-pulse"/><div><b>Scheduled maintenance</b><p>{liveControl.maintenanceMessage}</p></div><small>Operations temporarily limited</small></div>}
    {banner.length > 0 && <div className="site-announcement-stack" aria-live="polite">{banner.map(item => <article key={item.id} className={`site-announcement site-announcement-banner variant-${item.variant}`}><div><b>{item.title}</b><p>{item.body}</p></div><div className="site-announcement-actions">{item.ctaUrl && item.ctaText && <a className="site-announcement-cta" href={item.ctaUrl}>{item.ctaText}</a>}<button aria-label="Dismiss announcement" onClick={() => dismiss(item.id)}>×</button></div></article>)}</div>}
    {notice && <div className={`site-popup-layer mode-${notice.displayMode}`} role={notice.displayMode === 'modal' ? 'dialog' : 'status'} aria-modal={notice.displayMode === 'modal' ? 'true' : undefined} aria-label={notice.title}>
      <article className={`site-announcement site-announcement-popup variant-${notice.variant}`}>
        <div className="site-popup-kicker">PULSEPIT · {notice.displayMode === 'modal' ? 'ANNOUNCEMENT' : 'NOTICE'}</div>
        <button className="site-popup-close" aria-label="Dismiss notification" onClick={() => dismiss(notice.id)}>×</button>
        <h2>{notice.title}</h2><p>{notice.body}</p>
        <div className="site-announcement-actions">{notice.ctaUrl && notice.ctaText && <a className="site-announcement-cta" href={notice.ctaUrl} onClick={() => dismiss(notice.id)}>{notice.ctaText}</a>}<button onClick={() => dismiss(notice.id)}>Dismiss</button></div>
      </article>
    </div>}
  </>;
}
