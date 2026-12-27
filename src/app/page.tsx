export default function Home() {
  return (
    <section className="hero">
      <h1>Trade meme coins across <b>Solana</b>, <b>BNB Chain</b>, <b>Bitcoin</b> & <b>Ethereum</b></h1>
      <p className="sub">Discover memecoins across Solana, BNB Chain and Ethereum, manage liquidity pool configurations, connect a self-custody wallet, and use copy-trading risk controls. Open the Learn area for the original 8-lesson tutorial, complete encrypted in-house KYC, and review verified on-chain copy signals. Live swaps stay disabled until operators configure providers and complete security reviews.</p>
      <div className="cta">
        <a className="btn btn-primary" href="/signup">Create account</a>
        <a className="btn" href="/login">Sign in</a><a className="btn" href="/memecoins">Explore memecoins</a>
      </div>
      <div style={{ textAlign: 'center' }}>
        <a className="btn btn-google" href="/api/auth/google">Continue with Google</a>
      </div>
    </section>
  );
}
