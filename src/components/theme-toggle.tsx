'use client';
import { useEffect, useState } from 'react';

/** Light/dark theme toggle (replaces the old React/PHP skin switcher). */
export default function ThemeToggle() {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  useEffect(() => {
    const saved = (localStorage.getItem('pp-theme') as 'dark' | 'light') || 'dark';
    setTheme(saved);
    document.documentElement.setAttribute('data-theme', saved);
  }, []);

  function toggle() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    localStorage.setItem('pp-theme', next);
    document.documentElement.setAttribute('data-theme', next);
  }

  return (
    <button className="theme-btn" onClick={toggle} aria-label="Toggle light/dark theme" type="button">
      {theme === 'dark' ? '☀ Light' : '🌙 Dark'}
    </button>
  );
}
