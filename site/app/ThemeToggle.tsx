'use client';

import { useEffect, useState } from 'react';

type Theme = 'light' | 'dark';

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme | null>(null);

  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  }, []);

  function toggle() {
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('theme', next);
    } catch {
      // Private mode can refuse storage; the theme still changes for this visit.
    }
    setTheme(next);
  }

  const label = theme === 'dark' ? 'light' : 'dark';
  return (
    <button type="button" className="theme" onClick={toggle} aria-label={`Switch to ${label} mode`}>
      <span className="theme-swatch" aria-hidden="true" />
      {theme ? label : ''}
    </button>
  );
}
