import { requireUser } from '@/lib/server-guards';

export const metadata = { title: 'External AMM protocol links — Pulsepit' };

const protocols = [
  {
    chain: 'Ethereum', protocol: 'Uniswap v3', manager: '0xC36442b4a4522E871399CD717aBDD847Ab11FE88',
    url: 'https://app.uniswap.org/positions',
    docs: 'https://developers.uniswap.org/docs/protocols/v3/deployments/v3-ethereum-deployments',
    audit: 'https://developers.uniswap.org/docs/protocols/v3/audits',
    note: 'Official Ethereum mainnet NonfungiblePositionManager deployment. V3 LP positions are NFTs and are managed in Uniswap’s own interface.',
  },
  {
    chain: 'BNB Chain', protocol: 'Uniswap v3', manager: '0x7b8A01B39D58278b5DE7e48c8449c9f4F5170613',
    url: 'https://app.uniswap.org/positions',
    docs: 'https://developers.uniswap.org/docs/protocols/v3/deployments/v3-bnb-deployments',
    audit: 'https://developers.uniswap.org/docs/protocols/v3/audits',
    note: 'Official BNB Chain NonfungiblePositionManager deployment. Confirm the wallet network before interacting.',
  },
  {
    chain: 'Solana', protocol: 'Raydium CPMM', manager: 'CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C',
    url: 'https://raydium.io/liquidity/',
    docs: 'https://github.com/raydium-io/raydium-docs-v1/blob/main/products/cpmm/index.mdx',
    audit: 'https://github.com/raydium-io/raydium-docs-v1/tree/main/audits',
    note: 'Raydium Standard AMM (constant-product) supports deposit/withdraw instructions and LP tokens. Verify the canonical program address against current documentation and live chain state.',
  },
];

export default async function AmmProtocolsPage() {
  await requireUser();
  return <section className="auth-card wide">
    <h2>External AMM protocol connections</h2>
    <p className="fine">Pulsepit links to established third-party AMM interfaces for real on-chain positions. The protocol UIs execute wallet-signed transactions; Pulsepit does not custody tokens, deploy an AMM, or import/redeem those protocol positions into its internal LP ledger. Published audits are limited to specific code versions and scopes; verify the deployed contract/program and current audit materials before signing. These links do not certify every pool or token as safe.</p>
    <div className="protocol-grid">
      {protocols.map(protocol => <article className="protocol-card" key={`${protocol.chain}-${protocol.protocol}`}>
        <span className="pill">{protocol.chain}</span><h3>{protocol.protocol}</h3><p>{protocol.note}</p>
        <small>Position manager / program</small><code className="address-code">{protocol.manager}</code>
        <div className="protocol-actions"><a className="btn btn-primary" href={protocol.url} target="_blank" rel="noreferrer">Open official liquidity UI</a><a href={protocol.docs} target="_blank" rel="noreferrer">Deployment and program docs</a><a href={protocol.audit} target="_blank" rel="noreferrer">Audit references</a></div>
      </article>)}
    </div>
    <div className="kyc-banner"><b>Before signing:</b> check that the wallet is connected to the expected network; independently compare the contract/program address; check token mint/contract addresses, approvals and transfer taxes; understand concentrated-liquidity range and impermanent-loss risk; and never paste a recovery phrase into Pulsepit.</div>
    <p className="fine">Uniswap’s published V3 audit page lists ABDK Consulting reviews of core and periphery contracts and a Trail of Bits core review. Raydium publishes the CPMM program address and audit materials; verify the deployed program, upgrade authority and audit scope/version before using it.</p>
  </section>;
}
