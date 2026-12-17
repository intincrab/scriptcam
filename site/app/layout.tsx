import type { Metadata, Viewport } from 'next';
import { Inter_Tight, JetBrains_Mono } from 'next/font/google';
import './globals.css';

const sans = Inter_Tight({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-sans' });
const mono = JetBrains_Mono({ subsets: ['latin'], weight: ['400'], variable: '--font-mono' });

// Share images need an absolute URL. Vercel sets its production domain at build time; other hosts pass SITE_URL.
const site =
  process.env.SITE_URL ??
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : 'http://localhost:3210');

export const metadata: Metadata = {
  metadataBase: new URL(site),
  title: 'scriptcam — VHS for web apps',
  description: 'Write a Playwright script, like a test, and get a finished product video of your real app.',
  openGraph: {
    title: 'scriptcam — VHS for web apps',
    description: 'Write a Playwright script, like a test, and get a finished product video of your real app.',
    images: [{ url: '/og.png', width: 1200, height: 630, alt: 'scriptcam: VHS for web apps' }],
  },
  twitter: { card: 'summary_large_image', images: ['/og.png'] },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#faf9f6' },
    { media: '(prefers-color-scheme: dark)', color: '#131312' },
  ],
};

// Runs before paint so a saved or system dark theme never flashes light first.
const themeScript = `(function(){try{var t=localStorage.getItem('theme');if(t!=='light'&&t!=='dark'){t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}document.documentElement.dataset.theme=t}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        {/* Cloudflare Web Analytics: page views and visits, with no cookies. The token is public by design. */}
        <script
          type="module"
          src="https://static.cloudflareinsights.com/beacon.min.js"
          data-cf-beacon='{"token": "f9f10607d0d34081903b5c4c1165753a"}'
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
