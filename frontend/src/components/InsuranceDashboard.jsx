import React, { useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
} from 'recharts';
import { CloudRain, ShieldCheck, Lock, Plus, CheckCircle2, AlertTriangle, XCircle } from 'lucide-react';
import { formatDate, formatINR, formatShortHash } from '../utils/format';

export default function InsuranceDashboard({
  loans,
  policies,
  payouts,
  weatherReadings,
  summary,
  meta,
  onVerifyWeather,
  onTriggerPayout,
  onTopUpFund,
  onSelectLoan,
  onToast,
}) {
  const [region, setRegion] = useState('Karnataka');
  const [season, setSeason] = useState('Kharif 2026');
  const [scenario, setScenario] = useState('severe_drought');
  const [customMm, setCustomMm] = useState(290);
  const [autoPay, setAutoPay] = useState(true);
  const [lastResult, setLastResult] = useState(null);
  const [busy, setBusy] = useState(false);

  const fund = summary?.insurance_fund || {};

  const handleVerify = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await onVerifyWeather({
        region,
        season,
        scenario,
        custom_rainfall_mm: scenario === 'custom' ? Number(customMm) : null,
        auto_execute_payouts: autoPay,
      });
      setLastResult(res);
      onToast(`Verified ${res.reading.region} rainfall: ${res.reading.actual_mm} mm (${res.reading.severity})`);
    } catch (err) {
      onToast(err.message || 'Verification failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleQuickPayout = async (policy) => {
    const obs =
      policy.observed_rainfall_mm != null
        ? policy.observed_rainfall_mm
        : Math.round(policy.rainfall_threshold_mm * 0.62);
    setBusy(true);
    try {
      const res = await onTriggerPayout(policy.policy_code, obs);
      if (res.paid) {
        onToast(`Paid ${formatINR(res.payout_amount)} toward ${res.loan_code}`);
      } else {
        onToast(res.reason, 'error');
      }
    } catch (err) {
      onToast(err.message || 'Payout blocked', 'error');
    } finally {
      setBusy(false);
    }
  };

  const shortRegion = (r) => {
    const map = { Maharashtra: 'MH', Karnataka: 'KA', Punjab: 'PB', 'Andhra Pradesh': 'AP', 'Tamil Nadu': 'TN', 'Madhya Pradesh': 'MP', Gujarat: 'GJ', 'Uttar Pradesh': 'UP' };
    return map[r] || r.split(' ')[0];
  };

  const chartData = (weatherReadings || [])
    .slice(0, 6)
    .reverse()
    .map((r) => ({
      name: shortRegion(r.region),
      Actual: r.actual_mm,
      Threshold: r.threshold_mm,
      Normal: r.historical_avg_mm,
    }));

  const findLoan = (loanCode) => loans.find((l) => l.loan_code === loanCode);

  return (
    <div>
      <div className="kpi-grid">
        <div className="kpi-card contrast">
          <div className="kpi-label">Demo Insurance Fund</div>
          <div className="kpi-value">{formatINR(fund.current_balance || 0)}</div>
          <div className="kpi-hint">
            <button
              onClick={() => onTopUpFund(500000)}
              style={{
                border: 'none',
                background: 'rgba(255,255,255,0.14)',
                color: '#f6c48a',
                borderRadius: 6,
                padding: '3px 8px',
                cursor: 'pointer',
                fontSize: '0.73rem',
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                marginTop: 2,
              }}
            >
              <Plus size={12} /> Add ₹5L Demo Corpus
            </button>
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Reserved Liability</div>
          <div className="kpi-value">{formatINR(summary?.reserved_liability || 0)}</div>
          <div className="kpi-hint">Open unpaid policy caps</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Total Paid Out</div>
          <div className="kpi-value" style={{ color: 'var(--accent-amber)' }}>
            {formatINR(fund.total_paid_out || 0)}
          </div>
          <div className="kpi-hint">{payouts.length} payout(s) executed</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Active Policies</div>
          <div className="kpi-value">{policies.length}</div>
          <div className="kpi-hint">One-payout lock enabled</div>
        </div>
      </div>

      {/* Weather Verification Console + Rainfall Chart */}
      <div className="grid-asymmetric" style={{ marginBottom: 20 }}>
        <div className="card" style={{ marginBottom: 0 }}>
          <div className="card-header">
            <div>
              <div className="card-title">
                <CloudRain size={18} color="var(--accent-amber)" /> Seasonal Rainfall Verification Console
              </div>
              <div className="card-subtitle">
                Simulate regional rainfall, verify against policy thresholds, and trigger automated payouts.
              </div>
            </div>
          </div>
          <div className="card-body">
            <form onSubmit={handleVerify} style={{ display: 'grid', gap: 14 }}>
              <div className="form-grid">
                <div className="field">
                  <label>Region</label>
                  <select value={region} onChange={(e) => setRegion(e.target.value)}>
                    {(meta?.regions || ['Karnataka', 'Maharashtra', 'Punjab']).map((r) => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Season</label>
                  <select value={season} onChange={(e) => setSeason(e.target.value)}>
                    {(meta?.seasons || ['Kharif 2026', 'Rabi 2026']).map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Simulated Weather Scenario</label>
                  <select value={scenario} onChange={(e) => setScenario(e.target.value)}>
                    <option value="severe_drought">Severe Drought (44% avg)</option>
                    <option value="moderate_drought">Moderate Deficit (61% avg)</option>
                    <option value="normal">Normal Monsoon (96% avg)</option>
                    <option value="excess">Excess Rainfall (124% avg)</option>
                    <option value="custom">Custom Reading (mm)</option>
                  </select>
                </div>
                {scenario === 'custom' && (
                  <div className="field">
                    <label>Custom Rainfall (mm)</label>
                    <input type="number" min="0" max="2000" value={customMm} onChange={(e) => setCustomMm(e.target.value)} required />
                  </div>
                )}
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.84rem', cursor: 'pointer' }}>
                <input type="checkbox" checked={autoPay} onChange={(e) => setAutoPay(e.target.checked)} />
                Automatically execute eligible payouts & reduce loan balances on verification
              </label>

              <button type="submit" className="btn btn-amber" disabled={busy}>
                <CloudRain size={16} />
                {busy ? 'Verifying Oracle…' : 'Verify Rainfall & Evaluate Policies'}
              </button>
            </form>

            {lastResult && (
              <div style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
                <div className="alert alert-info" style={{ marginBottom: 10 }}>
                  <div>
                    <strong>Verified Reading:</strong> {lastResult.reading.region} ({lastResult.reading.season}) —{' '}
                    <strong className="mono">{lastResult.reading.actual_mm} mm</strong> vs threshold{' '}
                    <strong className="mono">{lastResult.reading.threshold_mm || lastResult.reading.default_threshold_mm} mm</strong> ({lastResult.reading.severity})
                  </div>
                </div>
                {lastResult.policy_evaluations?.length > 0 ? (
                  <div style={{ display: 'grid', gap: 8 }}>
                    {lastResult.policy_evaluations.map((ev) => (
                      <div
                        key={ev.policy_code}
                        className={`alert ${ev.blocked_duplicate ? 'alert-danger' : ev.paid ? 'alert-success' : ev.eligible ? 'alert-warning' : 'alert-info'}`}
                      >
                        {ev.blocked_duplicate ? (
                          <Lock size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                        ) : ev.paid ? (
                          <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                        ) : ev.eligible ? (
                          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                        ) : (
                          <XCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                        )}
                        <div>
                          <strong className="mono">{ev.policy_code}</strong> ({ev.loan_code}):{' '}
                          {ev.paid
                            ? `Paid ${formatINR(ev.payout_amount)} · Balance reduced to ${formatINR(ev.balance_after)}`
                            : ev.reason}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p style={{ fontSize: '0.82rem', color: 'var(--ink-muted)' }}>
                    No active insured policies found in {lastResult.reading.region} for {lastResult.reading.season}. Uninsured drought-hit loans (if any) were flagged for bank review.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="card" style={{ marginBottom: 0 }}>
          <div className="card-header">
            <div>
              <div className="card-title">Rainfall vs Policy Threshold</div>
              <div className="card-subtitle">Recent simulated readings (mm)</div>
            </div>
          </div>
          <div className="card-body" style={{ height: 290 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <XAxis dataKey="name" interval={0} tick={{ fontSize: 11, fill: '#43534a' }} />
                <YAxis tick={{ fontSize: 11, fill: '#43534a' }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="Actual" fill="#c4681a" radius={[5, 5, 0, 0]} />
                <Bar dataKey="Threshold" fill="#0e2a1b" radius={[5, 5, 0, 0]} />
                <Bar dataKey="Normal" fill="#8bb5a0" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Policy Registry */}
      <div className="card">
        <div className="card-header">
          <div>
            <div className="card-title">
              <ShieldCheck size={18} color="var(--success)" /> Policy Registry & Duplicate-Payout Locks
            </div>
            <div className="card-subtitle">Every policy enforces at most one payout per region and season.</div>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Policy</th>
                <th>Farmer & Loan</th>
                <th>Region / Season</th>
                <th>Coverage</th>
                <th>Threshold</th>
                <th>Observed</th>
                <th>Lock Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {policies.map((p) => (
                <tr key={p.policy_code}>
                  <td className="mono"><strong>{p.policy_code}</strong></td>
                  <td>
                    <strong>{p.farmer_name}</strong>
                    <div className="mono" style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>{p.loan_code} · Bal {formatINR(p.outstanding_balance)}</div>
                  </td>
                  <td>{p.region}<div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>{p.season}</div></td>
                  <td className="mono">{formatINR(p.coverage_amount)}</td>
                  <td className="mono">&lt; {p.rainfall_threshold_mm} mm</td>
                  <td className="mono">{p.observed_rainfall_mm != null ? `${p.observed_rainfall_mm} mm` : '—'}</td>
                  <td>
                    {p.payout_executed ? (
                      <span className="badge badge-danger">
                        <Lock size={11} /> Locked ({formatINR(p.payout_amount)})
                      </span>
                    ) : (
                      <span className="badge badge-success">Open</span>
                    )}
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        className={`btn btn-sm ${p.payout_executed ? 'btn-outline' : 'btn-amber'}`}
                        disabled={busy}
                        onClick={() => handleQuickPayout(p)}
                      >
                        {p.payout_executed ? 'Test Lock' : 'Trigger Payout'}
                      </button>
                      <button
                        className="btn btn-outline btn-sm"
                        onClick={() => {
                          const l = findLoan(p.loan_code);
                          if (l) onSelectLoan(l);
                        }}
                      >
                        Details
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Payout History */}
      <div className="card">
        <div className="card-header">
          <div className="card-title">Executed Weather Payouts ({payouts.length})</div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Policy / Loan</th>
                <th>Farmer</th>
                <th>Rainfall vs Trigger</th>
                <th>Payout</th>
                <th>Balance After</th>
                <th>Tx Hash</th>
                <th>Executed</th>
              </tr>
            </thead>
            <tbody>
              {payouts.map((py) => (
                <tr key={py.id}>
                  <td className="mono">
                    <strong>{py.policy_code}</strong>
                    <div style={{ fontSize: '0.74rem', color: 'var(--ink-muted)' }}>{py.loan_code}</div>
                  </td>
                  <td>{py.farmer_name}</td>
                  <td className="mono">{py.observed_rainfall_mm} mm / {py.threshold_mm} mm</td>
                  <td className="mono"><strong style={{ color: 'var(--success)' }}>{formatINR(py.amount)}</strong></td>
                  <td className="mono">{formatINR(py.balance_after)}</td>
                  <td className="mono" style={{ fontSize: '0.76rem' }}>{formatShortHash(py.tx_hash)}</td>
                  <td style={{ fontSize: '0.76rem', color: 'var(--ink-muted)' }}>{formatDate(py.executed_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
