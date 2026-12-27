import type { Metadata } from 'next';
import './globals.css';
import ThemeToggle from '@/components/theme-toggle';
import SiteExperience from '@/components/site-experience';

export const metadata: Metadata = {
  title: 'Pulsepit Live — Meme Coin Trading',
  description: 'Meme-coin trading across Solana, BSC, Bitcoin and Ethereum. Paper-first, KYC-gated live accounts.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip" href="#main">Skip to content</a>
        <header className="topbar">
          <a className="brand" href="/"><span className="brand-mark">P</span> pulse<b>pit</b> <span className="tag">LIVE</span></a>
          <nav className="nav">
            <a href="/markets">Markets</a><a href="/markets?view=new">New pairs</a><a href="/memecoins">Memecoins</a><a href="/copy">Traders</a><a href="/ai-bots">AI Bots</a><a href="/pools">Liquidity</a><a href="/portfolio">Portfolio</a><a href="/notifications" title="Notifications">Inbox</a>
            <details className="nav-more"><summary>More ▾</summary><div className="nav-more-menu"><a href="/compare">Compare markets</a><a href="/watchlists">Watchlists</a><a href="/wallet-intelligence">Smart wallets</a><a href="/notifications">Notifications</a><a href="/market-replay">Market replay</a><a href="/alerts">Alerts</a><a href="/badges">Collectible badges</a><a href="/market-intelligence">AI intelligence</a><a href="/marketing">Coin marketing</a><a href="/copy/messages">Trader messages</a><a href="/orders">Orders</a><a href="/wallet">Wallet</a><a href="/learn">Learn</a><a href="/kyc">KYC</a><a href="/developers">Developers / API</a><a href="/settings/whale-reach">Whale Reach</a><a href="/settings/integrations">Integrations</a><a href="/support">Support</a><a href="/admin">Admin</a></div></details>
          </nav>
          <ThemeToggle />
        </header>
        <SiteExperience />
        <main id="main">{children}</main>
        <footer className="foot">
          <p>Wallet swaps are wallet-signed and require operator-enabled routing. Pool records include an internal practice ledger; it is not on-chain custody. Real positions use external protocols. Memecoin discovery and risk scores are third-party data, not safety guarantees.</p>
        </footer>
      </body>
    </html>
  );
}
