'use client';
import { useEffect, useMemo, useState } from 'react';

type Feature = { key: string; label: string; description: string };
type Config = { maintenanceMode: boolean; maintenanceMessage: string; featureFlags: Record<string, boolean> };
type Environment = { liveTradingEnabled: boolean; liveTradingBaseEnabled: boolean; liveChainFlags: { bitcoin: boolean; solana: boolean; bnb: boolean; ethereum: boolean }; crossChainEnabled?: boolean; liFiApiConfigured?: boolean; paperTradingEnabled: boolean; liveTradingPaused: boolean; production: boolean };
const EMPTY_CONFIG: Config = { maintenanceMode: false, maintenanceMessage: 'Pulsepit is undergoing scheduled maintenance. Please check back shortly.', featureFlags: {} };
const EMPTY_ENV: Environment = { liveTradingEnabled: false, liveTradingBaseEnabled: false, liveChainFlags: { bitcoin: false, solana: false, bnb: false, ethereum: false }, paperTradingEnabled: false, liveTradingPaused: true, production: false };

export default function LiveSiteManager() {
  const [csrf, setCsrf] = useState('');
  const [config, setConfig] = useState<Config>(EMPTY_CONFIG);
  const [original, setOriginal] = useState<Config>(EMPTY_CONFIG);
  const [features, setFeatures] = useState<Feature[]>([]);
  const [environment, setEnvironment] = useState<Environment>(EMPTY_ENV);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [updatedByUserId, setUpdatedByUserId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('Loading live website controls…');

  async function load() {
    const [me, response] = await Promise.all([
      fetch('/api/me', { cache: 'no-store' }),
      fetch('/api/superadmin/live-management', { cache: 'no-store' }),
    ]);
    const [meData, data] = await Promise.all([me.json(), response.json()]);
    if (!response.ok) throw new Error(data.error || 'Unable to load site operations.');
    setCsrf(meData.csrf || '');
    setConfig(data.config);
    setOriginal(data.config);
    setFeatures(data.features || []);
    setEnvironment(data.environment || EMPTY_ENV);
    setUpdatedAt(data.updatedAt || null);
    setUpdatedByUserId(data.updatedByUserId ?? null);
    setMessage('Live website configuration is up to date.');
  }

  useEffect(() => { void load().catch(error => setMessage(String(error).replace('Error: ', ''))); }, []);
  const dirty = useMemo(() => JSON.stringify(config) !== JSON.stringify(original), [config, original]);

  function toggle(key: string, value: boolean) {
    setConfig(current => ({ ...current, featureFlags: { ...current.featureFlags, [key]: value } }));
  }

  function effective(feature: Feature) {
    if (config.maintenanceMode || config.featureFlags[feature.key] === false) return false;
    if (feature.key === 'liveTrading') return environment.liveTradingEnabled && !environment.liveTradingPaused;
    if (feature.key === 'paperTrading') return environment.paperTradingEnabled;
    if (feature.key === 'crossChainSwaps') return environment.crossChainEnabled === true && environment.liFiApiConfigured === true && environment.liveTradingEnabled && !environment.liveTradingPaused;
    return true;
  }

  async function save() {
    if (!dirty) return;
    const changed = features.filter(feature => config.featureFlags[feature.key] !== original.featureFlags[feature.key]);
    const summary = changed.map(feature => `${feature.label}: ${config.featureFlags[feature.key] ? 'ON' : 'OFF'}`).join('\n');
    const warning = config.maintenanceMode !== original.maintenanceMode ? `\nMaintenance mode: ${config.maintenanceMode ? 'ON' : 'OFF'}` : '';
    if (!window.confirm(`Publish website-wide controls now?\n\n${summary || 'No feature flags changed.'}${warning}\n\nExisting signed/on-chain transactions cannot be reversed.`)) return;
    setBusy(true);
    setMessage('Publishing live website controls…');
    try {
      const response = await fetch('/api/superadmin/live-management', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify(config),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not publish live settings.');
      setConfig(data.config);
      setOriginal(data.config);
      setUpdatedAt(data.updatedAt || new Date().toISOString());
      setUpdatedByUserId(data.updatedByUserId ?? null);
      setMessage('Website controls published. Server-side operation gates use the new settings; public notices refresh on the site configuration poll.');
    } catch (error) {
      setMessage(String(error).replace('Error: ', ''));
    } finally { setBusy(false); }
  }

  return <section className="superadmin-subsection">
    <div className="admin-section-head"><div><span className="eyebrow">LIVE WEBSITE OPERATIONS</span><h3>Live website management</h3><p>Publish maintenance mode and feature availability without redeploying. High-risk operations are checked again by their server-side API gates.</p></div><span className="admin-state good">Runtime controls</span></div>
    <article className="live-maintenance-card"><div><b>Global maintenance mode</b><p>When active, the public site shows a maintenance notice and gated mutations are rejected at the server. It cannot cancel transfers already broadcast to a blockchain, stop direct deposits to user-controlled addresses, or replace provider-level emergency controls.</p></div><label className="admin-toggle"><input type="checkbox" checked={config.maintenanceMode} disabled={busy} onChange={event => setConfig(current => ({ ...current, maintenanceMode: event.target.checked }))} /><span /><b>{config.maintenanceMode ? 'Maintenance ON' : 'Maintenance OFF'}</b></label><label className="site-message-field">Visitor message<textarea rows={2} maxLength={240} value={config.maintenanceMessage} onChange={event => setConfig(current => ({ ...current, maintenanceMessage: event.target.value }))} /></label></article>
    <div className="live-feature-grid">{features.map(feature => <label className="live-feature-row" key={feature.key}><span><b>{feature.label}</b><small>{feature.description}</small><code>{feature.key}</code><em className={`live-effective ${effective(feature) ? 'is-effective' : 'is-blocked'}`}>{effective(feature) ? 'Effective' : 'Not effective'}</em></span><input type="checkbox" checked={config.featureFlags[feature.key] !== false} disabled={busy} onChange={event => toggle(feature.key, event.target.checked)} /></label>)}</div>
    <div className="live-env-note"><b>Effective runtime guardrails</b><span>Environment: {environment.production ? 'Production' : 'Non-production'} · LIVE_TRADING_ENABLED: {environment.liveTradingBaseEnabled ? 'enabled' : 'disabled'} · Chain flags BTC {environment.liveChainFlags.bitcoin ? 'ON' : 'OFF'} / SOL {environment.liveChainFlags.solana ? 'ON' : 'OFF'} / BNB {environment.liveChainFlags.bnb ? 'ON' : 'OFF'} / ETH {environment.liveChainFlags.ethereum ? 'ON' : 'OFF'} · Cross-chain env: {environment.crossChainEnabled ? 'ON' : 'OFF'} · LI.FI key: {environment.liFiApiConfigured ? 'configured' : 'optional / absent'} · PAPER_TRADING_ENABLED: {environment.paperTradingEnabled ? 'enabled' : 'disabled'} · Global trading pause: {environment.liveTradingPaused ? 'ON' : 'OFF'}</span><p>A feature can be switched on above but remains unavailable when its deployment environment flag, KYC requirement, chain configuration or emergency kill switch blocks it. The environment and emergency pause cannot be overridden from this panel.</p></div>
    <div className="permission-actions"><span>{dirty ? 'Unpublished changes are present.' : 'No unpublished changes.'} {updatedAt ? `Last published ${new Date(updatedAt).toLocaleString()}${updatedByUserId ? ` by staff #${updatedByUserId}` : ''}.` : 'No previous publication record.'}</span><div><button className="btn btn-small" disabled={!dirty || busy} onClick={() => { setConfig(original); setMessage('Unpublished site changes discarded.'); }}>Discard</button><button className="btn btn-primary btn-small" disabled={!dirty || busy} onClick={() => void save()}>{busy ? 'Publishing…' : 'Publish live controls'}</button></div></div>
    <p className="admin-feedback" role="status">{message}</p>
  </section>;
}
