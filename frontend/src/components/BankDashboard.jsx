import React, { useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Cell,
  PieChart,
  Pie,
} from 'recharts';
import { AlertTriangle, BrainCircuit, ShieldCheck, ShieldOff, FileSearch } from 'lucide-react';
import { formatINR, riskBadgeClass, statusBadgeClass } from '../utils/format';

export default function BankDashboard({
  activeTab,
  loans,
  summary,
  meta,
  onSelectLoan,
}) {
  const [riskFilter, setRiskFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');

  const reviewQueue = loans.filter(
    (l) => l.needs_bank_review && l.status === 'Approved' && l.outstanding_balance > 0
  );

  const filtered = loans.filter((l) => {
    const rOk = riskFilter === 'All' || l.risk_tier === riskFilter;
    const sOk = statusFilter === 'All' || l.status === statusFilter;
    return rOk && sOk;
  });

  const riskChartData = [
    { name: 'Low Risk', value: summary?.risk_distribution?.Low || 0, color: '#0d6e52' },
    { name: 'Medium Risk', value: summary?.risk_distribution?.Medium || 0, color: '#c4681a' },
    { name: 'High Risk', value: summary?.risk_distribution?.High || 0, color: '#b42318' },
  ];

  const statusChartData = Object.entries(summary?.status_distribution || {}).map(
    ([name, value]) => ({ name, value })
  );

  const model = meta?.model_metrics || {};
  const importanceData = Object.entries(model.feature_importances || {})
    .slice(0, 6)
    .map(([key, val]) => ({
      name: (model.feature_labels?.[key] || key).replace(' (acres)', '').replace(' (₹ Lakhs)', ''),
      weight: Math.round(val * 1000) / 10,
    }));

  if (activeTab === 'reviews') {
    return (
      <div>
        <div className="alert alert-warning" style={{ marginBottom: 18 }}>
          <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>Shortfall & Uninsured Balance Review Queue:</strong> Loans appear here when seasonal drought occurs on an uninsured loan or when an insurance payout does not fully cover the outstanding balance.
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <div className="card-title">Flagged Accounts ({reviewQueue.length})</div>
              <div className="card-subtitle">Restructure, extend tenure, issue reminder, or mark resolved.</div>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Loan ID</th>
                  <th>Farmer</th>
                  <th>Insurance</th>
                  <th>Remaining Balance</th>
                  <th>Review Status</th>
                  <th>Flag Reason</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {reviewQueue.map((loan) => (
                  <tr key={loan.loan_code}>
                    <td className="mono"><strong>{loan.loan_code}</strong></td>
                    <td>
                      <strong>{loan.farmer_name}</strong>
                      <div style={{ fontSize: '0.76rem', color: 'var(--ink-muted)' }}>{loan.crop_type} · {loan.region}</div>
                    </td>
                    <td>
                      {loan.insured ? (
                        <span className="badge badge-info">Paid {formatINR(loan.policy?.payout_amount || 0)}</span>
                      ) : (
                        <span className="badge badge-danger">Uninsured</span>
                      )}
                    </td>
                    <td className="mono"><strong style={{ color: 'var(--danger)' }}>{formatINR(loan.outstanding_balance)}</strong></td>
                    <td><span className="badge badge-warning">{loan.review_status}</span></td>
                    <td style={{ maxWidth: 280, fontSize: '0.8rem', color: 'var(--ink-secondary)' }}>{loan.review_note}</td>
                    <td>
                      <button className="btn btn-primary btn-sm" onClick={() => onSelectLoan(loan)}>
                        Review Account
                      </button>
                    </td>
                  </tr>
                ))}
                {reviewQueue.length === 0 && (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', padding: 36, color: 'var(--ink-muted)' }}>
                      No flagged unpaid balances right now. All accounts are healthy!
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="kpi-grid">
        <div className="kpi-card contrast">
          <div className="kpi-label">Total Disbursed</div>
          <div className="kpi-value">{formatINR(summary?.total_disbursed || 0)}</div>
          <div className="kpi-hint">{formatINR(summary?.total_repaid || 0)} repaid / covered</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Outstanding Exposure</div>
          <div className="kpi-value">{formatINR(summary?.total_outstanding || 0)}</div>
          <div className="kpi-hint">Across {summary?.total_loans || 0} total loans</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Pending Decisions</div>
          <div className="kpi-value">{summary?.status_distribution?.Pending || 0}</div>
          <div className="kpi-hint">Ready for SHAP review</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Shortfall Review Queue</div>
          <div className="kpi-value" style={{ color: reviewQueue.length > 0 ? 'var(--accent-amber)' : 'var(--success)' }}>
            {reviewQueue.length}
          </div>
          <div className="kpi-hint">Unpaid / uninsured balances</div>
        </div>
      </div>

      {/* Analytics Row */}
      <div className="grid-2" style={{ marginBottom: 20 }}>
        <div className="card" style={{ marginBottom: 0 }}>
          <div className="card-header">
            <div>
              <div className="card-title">Portfolio Risk Distribution</div>
              <div className="card-subtitle">Classification by Scikit-learn + SHAP engine</div>
            </div>
          </div>
          <div className="card-body" style={{ height: 225, display: 'flex', alignItems: 'center' }}>
            <ResponsiveContainer width="55%" height="100%">
              <PieChart>
                <Pie data={riskChartData} dataKey="value" nameKey="name" innerRadius={48} outerRadius={78} paddingAngle={3}>
                  {riskChartData.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
            <div style={{ display: 'grid', gap: 10, fontSize: '0.86rem' }}>
              {riskChartData.map((r) => (
                <div key={r.name} style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                  <span style={{ width: 12, height: 12, borderRadius: 3, background: r.color, display: 'inline-block' }} />
                  <span>{r.name}:</span>
                  <strong className="mono">{r.value}</strong>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="card" style={{ marginBottom: 0 }}>
          <div className="card-header">
            <div>
              <div className="card-title">Loan Status Breakdown</div>
              <div className="card-subtitle">Real-time workflow stage counts</div>
            </div>
          </div>
          <div className="card-body" style={{ height: 225 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={statusChartData} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#43534a' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#43534a' }} />
                <Tooltip />
                <Bar dataKey="value" fill="#0e2a1b" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Application Queue Table */}
      <div className="card">
        <div className="card-header">
          <div>
            <div className="card-title">
              <FileSearch size={18} /> Loan Applications & Approval Queue
            </div>
            <div className="card-subtitle">Inspect SHAP explanations before recording Approve, Hold, or Reject decisions.</div>
          </div>
          <div className="filter-pills">
            {['All', 'Pending', 'Approved', 'Hold', 'Rejected', 'Closed'].map((st) => (
              <button key={st} className={`filter-pill ${statusFilter === st ? 'active' : ''}`} onClick={() => setStatusFilter(st)}>
                {st}
              </button>
            ))}
          </div>
        </div>

        <div style={{ padding: '10px 22px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', background: 'var(--bg-surface-alt)' }}>
          <span style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--ink-muted)', textTransform: 'uppercase' }}>Risk Filter:</span>
          {['All', 'Low', 'Medium', 'High'].map((r) => (
            <button key={r} className={`filter-pill ${riskFilter === r ? 'active' : ''}`} onClick={() => setRiskFilter(r)}>
              {r}
            </button>
          ))}
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Loan ID</th>
                <th>Farmer & Crop</th>
                <th>Loan Amt</th>
                <th>Balance</th>
                <th>XAI Risk</th>
                <th>Insurance</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((loan) => (
                <tr key={loan.loan_code}>
                  <td className="mono"><strong>{loan.loan_code}</strong></td>
                  <td>
                    <strong>{loan.farmer_name}</strong>
                    <div style={{ fontSize: '0.76rem', color: 'var(--ink-muted)' }}>{loan.crop_type} · {loan.region} · {loan.irrigation_type}</div>
                  </td>
                  <td className="mono">{formatINR(loan.loan_amount)}</td>
                  <td className="mono">{formatINR(loan.outstanding_balance)}</td>
                  <td>
                    <span className={`badge ${riskBadgeClass(loan.risk_tier)}`}>
                      {loan.risk_tier} ({loan.risk_score}%)
                    </span>
                  </td>
                  <td>
                    {loan.policy ? (
                      <span className="badge badge-success">
                        <ShieldCheck size={12} /> {loan.policy.payout_executed ? 'Paid Out' : 'Insured'}
                      </span>
                    ) : (
                      <span className="badge badge-neutral">
                        <ShieldOff size={12} /> Uninsured
                      </span>
                    )}
                  </td>
                  <td>
                    <span className={`badge ${statusBadgeClass(loan.status)}`}>{loan.status}</span>
                    {loan.needs_bank_review && loan.status === 'Approved' && (
                      <div style={{ fontSize: '0.7rem', color: 'var(--warning)', fontWeight: 700, marginTop: 2 }}>
                        Review Flagged
                      </div>
                    )}
                  </td>
                  <td>
                    <button className="btn btn-primary btn-sm" onClick={() => onSelectLoan(loan)}>
                      {loan.status === 'Pending' ? 'Review & Decide' : 'Inspect XAI'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ML Transparency Card */}
      {model.model_type && (
        <div className="card">
          <div className="card-header">
            <div>
              <div className="card-title">
                <BrainCircuit size={18} color="var(--success)" /> Model Card — Scikit-learn + SHAP Transparency
              </div>
              <div className="card-subtitle">
                {model.model_type} trained on {model.training_rows} synthetic agricultural loan records.
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <span className="badge badge-dark">Accuracy: {((model.accuracy || 0) * 100).toFixed(1)}%</span>
              <span className="badge badge-success">ROC-AUC: {Number(model.roc_auc || 0).toFixed(3)}</span>
            </div>
          </div>
          <div className="card-body" style={{ height: 220 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={importanceData} layout="vertical" margin={{ top: 0, right: 24, left: 24, bottom: 0 }}>
                <XAxis type="number" unit="%" tick={{ fontSize: 12, fill: '#43534a' }} />
                <YAxis type="category" dataKey="name" width={160} tick={{ fontSize: 12, fill: '#14211a' }} />
                <Tooltip formatter={(v) => [`${v}%`, 'Global Importance']} />
                <Bar dataKey="weight" fill="#c4681a" radius={[0, 6, 6, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}
