import React, { useState } from 'react';
import { Sprout, BrainCircuit, CloudRain, ShieldCheck, Landmark, UserCheck, Lock } from 'lucide-react';

const heroFarm = "data:image/svg+xml," + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#173d29"/><stop offset="1" stop-color="#8bb65b"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>'
);

export default function AuthView({ mode, regions, onLogin, onRegister }) {
  const [tab, setTab] = useState('login');
  const [email, setEmail] = useState('farmer@agritrust.demo');
  const [password, setPassword] = useState('farmer123');
  const [name, setName] = useState('');
  const [role, setRole] = useState('farmer');
  const [region, setRegion] = useState('Maharashtra');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (tab === 'login') {
        await onLogin(email, password);
      } else {
        await onRegister({ name, email, password, role, region, phone });
      }
    } catch (err) {
      setError(err.message || 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  const quickLogin = async (em, pw) => {
    setEmail(em);
    setPassword(pw);
    setError('');
    setBusy(true);
    try {
      await onLogin(em, pw);
    } catch (err) {
      setError(err.message || 'Login failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <section className="auth-hero">
        <img src={heroFarm} alt="Sunlit terraced Indian farmland" className="auth-hero-bg" />
        <div className="auth-hero-scrim" />

        <div className="auth-hero-content">
          <div className="brand-mark" style={{ marginBottom: 42 }}>
            <div className="brand-icon">
              <Sprout size={21} />
            </div>
            <span className="brand-wordmark">AgriTrust</span>
          </div>

          <h1 className="auth-hero-headline">
            Transparent credit & weather-triggered protection for every harvest.
          </h1>
          <p className="auth-hero-sub">
            Explainable AI loan risk scoring built with Scikit-learn and SHAP, bank-led approval controls,
            parametric seasonal rainfall insurance, and an auditable Solidity ledger that prevents duplicate payouts.
          </p>

          <div className="hero-flow-strip">
            <div className="hero-pillar">
              <div className="hero-pillar-title">
                <BrainCircuit size={15} color="#f6c48a" /> Explainable AI (SHAP)
              </div>
              <div className="hero-pillar-desc">Low / Medium / High risk tier backed by per-feature reason codes.</div>
            </div>
            <div className="hero-pillar">
              <div className="hero-pillar-title">
                <Landmark size={15} color="#f6c48a" /> Bank-Led Decisions
              </div>
              <div className="hero-pillar-desc">Approve, hold, or reject with recorded rationale and shortfall review queue.</div>
            </div>
            <div className="hero-pillar">
              <div className="hero-pillar-title">
                <CloudRain size={15} color="#f6c48a" /> Weather Oracle Trigger
              </div>
              <div className="hero-pillar-desc">Simulated seasonal rainfall verified against regional policy thresholds.</div>
            </div>
            <div className="hero-pillar">
              <div className="hero-pillar-title">
                <Lock size={15} color="#f6c48a" /> Duplicate-Payout Lock
              </div>
              <div className="hero-pillar-desc">Smart contract & SQLite guards enforce one payout per policy/season.</div>
            </div>
          </div>
        </div>

        <div className="auth-hero-footer">
          <span>React + FastAPI</span>
          <span>Scikit-learn + SHAP</span>
          <span>SQLite</span>
          <span>Solidity + Hardhat</span>
          <span>Hackathon Demo (Synthetic Data)</span>
        </div>
      </section>

      <section className="auth-panel">
        <div className="auth-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.65rem' }}>
              {tab === 'login' ? 'Sign in' : 'Create account'}
            </h2>
            <span className={`mode-pill ${mode === 'live' ? 'live' : 'demo'}`}>
              {mode === 'live' ? 'Live FastAPI' : 'Interactive Demo'}
            </span>
          </div>
          <p style={{ fontSize: '0.84rem', color: 'var(--ink-muted)', marginTop: 4 }}>
            Access the Farmer, Bank Officer, or Insurance Admin workspace.
          </p>

          <div className="auth-tabs">
            <button type="button" className={`auth-tab ${tab === 'login' ? 'active' : ''}`} onClick={() => setTab('login')}>
              Sign In
            </button>
            <button type="button" className={`auth-tab ${tab === 'register' ? 'active' : ''}`} onClick={() => setTab('register')}>
              Register
            </button>
          </div>

          {error && (
            <div className="alert alert-danger" style={{ marginBottom: 14 }}>
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} style={{ display: 'grid', gap: 13 }}>
            {tab === 'register' && (
              <>
                <div className="field">
                  <label>Full Name</label>
                  <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g., Suresh Patil" required />
                </div>
                <div className="form-grid">
                  <div className="field">
                    <label>Role</label>
                    <select value={role} onChange={(e) => setRole(e.target.value)}>
                      <option value="farmer">Farmer</option>
                      <option value="bank">Bank Officer</option>
                      <option value="insurance">Insurance Admin</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>Region</label>
                    <select value={region} onChange={(e) => setRegion(e.target.value)}>
                      {(regions || ['Maharashtra', 'Punjab', 'Karnataka']).map((r) => (
                        <option key={r} value={r}>{r}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="field">
                  <label>Phone (optional)</label>
                  <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98000 00000" />
                </div>
              </>
            )}

            <div className="field">
              <label>Email Address</label>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@agritrust.demo" required />
            </div>

            <div className="field">
              <label>Password</label>
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" required minLength={6} />
            </div>

            <button type="submit" className="btn btn-primary btn-full" disabled={busy} style={{ padding: '12px 16px', marginTop: 4 }}>
              {busy ? 'Please wait…' : tab === 'login' ? 'Enter AgriTrust Portal' : 'Register & Continue'}
            </button>
          </form>

          <div className="quick-demo-box">
            <div className="quick-demo-label">One-Click Hackathon Demo Roles</div>
            <div className="quick-demo-grid">
              <button type="button" className="demo-role-btn" onClick={() => quickLogin('farmer@agritrust.demo', 'farmer123')} disabled={busy}>
                <UserCheck size={16} color="var(--success)" />
                <strong>Farmer</strong>
                <span>Apply & Repay</span>
              </button>
              <button type="button" className="demo-role-btn" onClick={() => quickLogin('bank@agritrust.demo', 'bank123')} disabled={busy}>
                <Landmark size={16} color="var(--bg-obsidian)" />
                <strong>Bank</strong>
                <span>XAI & Review</span>
              </button>
              <button type="button" className="demo-role-btn" onClick={() => quickLogin('insurance@agritrust.demo', 'insure123')} disabled={busy}>
                <ShieldCheck size={16} color="var(--accent-amber)" />
                <strong>Insurance</strong>
                <span>Rain & Payouts</span>
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
