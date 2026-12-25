import React, { useState } from 'react';
import {
  PlusCircle,
  BrainCircuit,
  ShieldCheck,
  ShieldOff,
  FileText,
  ArrowRight,
  CloudRain,
} from 'lucide-react';
import ShapExplanation from './ShapExplanation';
import { formatINR, riskBadgeClass, statusBadgeClass } from '../utils/format';

export default function FarmerDashboard({
  activeTab,
  setActiveTab,
  user,
  loans,
  weatherReadings,
  meta,
  onPreviewRisk,
  onCreateLoan,
  onSelectLoan,
  onToast,
}) {
  const [form, setForm] = useState({
    crop_type: 'Cotton',
    region: user.region || 'Maharashtra',
    season: 'Kharif 2026',
    land_acres: 4.5,
    annual_income: 320000,
    existing_debt: 60000,
    irrigation_type: 'Borewell',
    repayment_score: 695,
    loan_amount: 140000,
    wants_insurance: true,
    coverage_plan: 'standard',
  });
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);

  const totalBalance = loans
    .filter((l) => l.status === 'Approved')
    .reduce((acc, l) => acc + Number(l.outstanding_balance || 0), 0);
  const activeInsured = loans.filter((l) => l.insured && l.status === 'Approved').length;
  const totalPayoutsReceived = loans.reduce(
    (acc, l) => acc + Number(l.policy?.payout_amount || 0),
    0
  );

  const baseline =
    meta?.region_baselines?.find(
      (b) => b.region === form.region && b.season === form.season
    ) ||
    meta?.region_baselines?.find((b) => b.region === form.region) || {
      default_threshold_mm: 480,
      historical_avg_mm: 680,
    };

  const handleField = (key, val) => {
    setForm((prev) => ({ ...prev, [key]: val }));
  };

  const handlePreview = async () => {
    setBusy(true);
    try {
      const res = await onPreviewRisk({
        ...form,
        land_acres: Number(form.land_acres),
        annual_income: Number(form.annual_income),
        existing_debt: Number(form.existing_debt),
        repayment_score: Number(form.repayment_score),
        loan_amount: Number(form.loan_amount),
      });
      setPreview(res);
    } catch (err) {
      onToast(err.message || 'Risk preview failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const created = await onCreateLoan({
        ...form,
        land_acres: Number(form.land_acres),
        annual_income: Number(form.annual_income),
        existing_debt: Number(form.existing_debt),
        repayment_score: Number(form.repayment_score),
        loan_amount: Number(form.loan_amount),
        wants_insurance: form.coverage_plan !== 'none',
      });
      setPreview(created.xai);
      onToast(`Application ${created.loan_code} submitted for bank review`);
      setActiveTab('overview');
      onSelectLoan(created);
    } catch (err) {
      onToast(err.message || 'Could not submit application', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (activeTab === 'apply') {
    const plans = meta?.insurance_plans || {};
    return (
      <div>
        <div className="grid-asymmetric">
          <div className="card">
            <div className="card-header">
              <div>
                <div className="card-title">
                  <PlusCircle size={18} color="var(--accent-amber)" /> New Crop Loan Application
                </div>
                <div className="card-subtitle">
                  Submit farm financials to receive an instant Explainable AI risk assessment before bank review.
                </div>
              </div>
            </div>
            <div className="card-body">
              <form onSubmit={handleSubmit} style={{ display: 'grid', gap: 18 }}>
                <div className="form-grid">
                  <div className="field">
                    <label>Crop Type</label>
                    <select value={form.crop_type} onChange={(e) => handleField('crop_type', e.target.value)}>
                      {(meta?.crops || ['Cotton', 'Rice', 'Wheat', 'Pulses']).map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Region / State</label>
                    <select value={form.region} onChange={(e) => handleField('region', e.target.value)}>
                      {(meta?.regions || ['Maharashtra', 'Karnataka', 'Punjab']).map((r) => (
                        <option key={r} value={r}>{r}</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Season</label>
                    <select value={form.season} onChange={(e) => handleField('season', e.target.value)}>
                      {(meta?.seasons || ['Kharif 2026', 'Rabi 2026']).map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Irrigation Facility</label>
                    <select value={form.irrigation_type} onChange={(e) => handleField('irrigation_type', e.target.value)}>
                      {(meta?.irrigation_types || ['Drip / Sprinkler', 'Canal', 'Borewell', 'Rainfed']).map((i) => (
                        <option key={i} value={i}>{i}</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Cultivated Land (Acres)</label>
                    <input type="number" step="0.1" min="0.5" max="200" value={form.land_acres} onChange={(e) => handleField('land_acres', e.target.value)} required />
                  </div>
                  <div className="field">
                    <label>Annual Farm Income (₹)</label>
                    <input type="number" min="30000" step="5000" value={form.annual_income} onChange={(e) => handleField('annual_income', e.target.value)} required />
                  </div>
                  <div className="field">
                    <label>Existing Debt (₹)</label>
                    <input type="number" min="0" step="5000" value={form.existing_debt} onChange={(e) => handleField('existing_debt', e.target.value)} required />
                  </div>
                  <div className="field">
                    <label>Requested Loan Amount (₹)</label>
                    <input type="number" min="10000" step="5000" value={form.loan_amount} onChange={(e) => handleField('loan_amount', e.target.value)} required />
                  </div>
                  <div className="field full">
                    <label>Credit / Historical Repayment Score ({form.repayment_score} / 900)</label>
                    <input type="range" min="400" max="860" value={form.repayment_score} onChange={(e) => handleField('repayment_score', e.target.value)} />
                    <span className="field-hint">Synthetic demo score used by the Scikit-learn credit risk model.</span>
                  </div>
                </div>

                {/* Optional Weather Insurance Selection */}
                <div>
                  <label style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--ink-secondary)', display: 'block', marginBottom: 8 }}>
                    Optional Weather-Triggered Insurance Coverage
                  </label>
                  <div className="plan-picker">
                    <button
                      type="button"
                      className={`plan-option ${form.coverage_plan === 'none' ? 'selected' : ''}`}
                      onClick={() => handleField('coverage_plan', 'none')}
                    >
                      <strong>No Insurance</strong>
                      <span>Uninsured loan. Full balance remains due even during drought deficit.</span>
                    </button>
                    <button
                      type="button"
                      className={`plan-option ${form.coverage_plan === 'standard' ? 'selected' : ''}`}
                      onClick={() => handleField('coverage_plan', 'standard')}
                    >
                      <strong>Standard (60%)</strong>
                      <span>
                        Cover {formatINR(Number(form.loan_amount) * 0.6)} · Trigger &lt; {baseline.default_threshold_mm} mm · Demo fee {formatINR(Number(form.loan_amount) * 0.032)}
                      </span>
                    </button>
                    <button
                      type="button"
                      className={`plan-option ${form.coverage_plan === 'comprehensive' ? 'selected' : ''}`}
                      onClick={() => handleField('coverage_plan', 'comprehensive')}
                    >
                      <strong>Comprehensive (85%)</strong>
                      <span>
                        Cover {formatINR(Number(form.loan_amount) * 0.85)} · Trigger &lt; {(baseline.default_threshold_mm * 1.06).toFixed(0)} mm · Demo fee {formatINR(Number(form.loan_amount) * 0.048)}
                      </span>
                    </button>
                  </div>
                  {form.coverage_plan !== 'none' && plans[form.coverage_plan] && (
                    <p style={{ fontSize: '0.78rem', color: 'var(--ink-muted)', marginTop: 8 }}>
                      <strong>Policy Conditions:</strong> {plans[form.coverage_plan].conditions}
                    </p>
                  )}
                </div>

                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-outline" onClick={handlePreview} disabled={busy}>
                    <BrainCircuit size={16} /> Preview SHAP Risk Explanation
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    Submit Loan Application <ArrowRight size={15} />
                  </button>
                </div>
              </form>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <div>
                <div className="card-title">
                  <BrainCircuit size={18} color="var(--success)" /> Live Explainable AI Preview
                </div>
                <div className="card-subtitle">See exactly why the model predicts Low, Medium, or High risk.</div>
              </div>
            </div>
            <div className="card-body">
              {preview ? (
                <ShapExplanation xai={preview} />
              ) : (
                <div style={{ padding: '32px 12px', textAlign: 'center', color: 'var(--ink-muted)' }}>
                  <BrainCircuit size={36} style={{ opacity: 0.35, marginBottom: 10 }} />
                  <p style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--ink-secondary)' }}>
                    Ready to explain your application
                  </p>
                  <p style={{ fontSize: '0.82rem', marginTop: 6 }}>
                    Click <strong>Preview SHAP Risk Explanation</strong> to inspect feature-by-feature contributions before submitting to the bank.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      {/* End-to-End Visual Workflow Strip */}
      <div className="workflow-strip">
        {[
          ['Step 1', 'Farmer Applies', true],
          ['Step 2', 'SHAP Risk Score', true],
          ['Step 3', 'Bank Decision', loans.some((l) => l.status !== 'Pending')],
          ['Step 4', 'Policy Option', activeInsured > 0],
          ['Step 5', 'Rain Verification', totalPayoutsReceived > 0],
          ['Step 6', 'Balance & Audit', loans.some((l) => l.repayments?.length > 0)],
        ].map(([num, title, done]) => (
          <div className={`wf-step ${done ? 'active' : ''}`} key={num}>
            <span className="wf-step-num">{num}</span>
            <span className="wf-step-title">{title}</span>
          </div>
        ))}
      </div>

      <div className="kpi-grid">
        <div className="kpi-card contrast">
          <div className="kpi-label">Outstanding Balance</div>
          <div className="kpi-value">{formatINR(totalBalance)}</div>
          <div className="kpi-hint">Across active disbursed loans</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">My Applications</div>
          <div className="kpi-value">{loans.length}</div>
          <div className="kpi-hint">{loans.filter((l) => l.status === 'Pending').length} awaiting bank review</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Active Insured Policies</div>
          <div className="kpi-value">{activeInsured}</div>
          <div className="kpi-hint">Protected by rainfall oracle</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Insurance Payouts Applied</div>
          <div className="kpi-value">{formatINR(totalPayoutsReceived)}</div>
          <div className="kpi-hint">Credited directly to bank balance</div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <div className="card-title">
              <FileText size={18} /> My Crop Loans & Risk Explanations
            </div>
            <div className="card-subtitle">Select any loan to inspect SHAP reasons, insurance terms, weather checks, or record repayments.</div>
          </div>
          <button className="btn btn-amber btn-sm" onClick={() => setActiveTab('apply')}>
            <PlusCircle size={15} /> Apply for Crop Loan
          </button>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Loan ID</th>
                <th>Crop & Region</th>
                <th>Principal</th>
                <th>Balance</th>
                <th>AI Risk</th>
                <th>Insurance</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {loans.map((loan) => (
                <tr key={loan.loan_code}>
                  <td className="mono"><strong>{loan.loan_code}</strong></td>
                  <td>
                    <strong>{loan.crop_type}</strong>
                    <div style={{ fontSize: '0.76rem', color: 'var(--ink-muted)' }}>{loan.region} · {loan.season}</div>
                  </td>
                  <td className="mono">{formatINR(loan.loan_amount)}</td>
                  <td className="mono"><strong>{formatINR(loan.outstanding_balance)}</strong></td>
                  <td>
                    <span className={`badge ${riskBadgeClass(loan.risk_tier)}`}>
                      {loan.risk_tier} ({loan.risk_score}%)
                    </span>
                  </td>
                  <td>
                    {loan.policy ? (
                      <span className={`badge ${loan.policy.payout_executed ? 'badge-success' : 'badge-info'}`}>
                        <ShieldCheck size={12} /> {loan.policy.payout_executed ? 'Paid Out' : 'Active'}
                      </span>
                    ) : (
                      <span className="badge badge-neutral">
                        <ShieldOff size={12} /> Uninsured
                      </span>
                    )}
                  </td>
                  <td>
                    <span className={`badge ${statusBadgeClass(loan.status)}`}>{loan.status}</span>
                  </td>
                  <td>
                    <button className="btn btn-outline btn-sm" onClick={() => onSelectLoan(loan)}>
                      View Details
                    </button>
                  </td>
                </tr>
              ))}
              {loans.length === 0 && (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: 36, color: 'var(--ink-muted)' }}>
                    No loan applications yet. Submit your first crop loan to see live SHAP risk scoring.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Regional Rainfall Snapshot */}
      <div className="card">
        <div className="card-header">
          <div>
            <div className="card-title">
              <CloudRain size={18} color="var(--accent-amber)" /> Latest Verified Regional Rainfall
            </div>
            <div className="card-subtitle">Simulated weather oracle readings compared against seasonal policy thresholds.</div>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Region</th>
                <th>Season</th>
                <th>Actual (mm)</th>
                <th>Threshold (mm)</th>
                <th>Normal Avg</th>
                <th>Severity</th>
              </tr>
            </thead>
            <tbody>
              {(weatherReadings || []).slice(0, 5).map((r) => (
                <tr key={r.id}>
                  <td><strong>{r.region}</strong></td>
                  <td>{r.season}</td>
                  <td className="mono"><strong>{r.actual_mm} mm</strong></td>
                  <td className="mono">{r.threshold_mm} mm</td>
                  <td className="mono">{r.historical_avg_mm} mm</td>
                  <td>
                    <span className={`badge ${r.severity.includes('Severe') ? 'badge-danger' : r.severity.includes('Moderate') ? 'badge-warning' : 'badge-success'}`}>
                      {r.severity}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
