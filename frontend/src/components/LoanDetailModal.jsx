import React, { useState } from 'react';
import { X, ShieldCheck, ShieldOff, Copy, CheckCircle2, AlertTriangle, Banknote, CloudRain } from 'lucide-react';
import ShapExplanation from './ShapExplanation';
import { formatINR, formatDate, formatShortHash, riskBadgeClass, statusBadgeClass } from '../utils/format';

export default function LoanDetailModal({
  loan,
  userRole,
  insurancePlans,
  onClose,
  onDecide,
  onReview,
  onRepay,
  onEnrollInsurance,
  onTriggerPayout,
  onToast,
}) {
  const [decisionReason, setDecisionReason] = useState(
    loan.risk_tier === 'High'
      ? 'High debt-to-income and rainfall exposure; review required.'
      : 'Reviewed SHAP risk drivers and repayment capacity.'
  );
  const [activateIns, setActivateIns] = useState(loan.wants_insurance || loan.coverage_plan !== 'none');
  const [selectedPlan, setSelectedPlan] = useState(
    loan.coverage_plan && loan.coverage_plan !== 'none' ? loan.coverage_plan : 'standard'
  );
  const [repayAmount, setRepayAmount] = useState(
    loan.outstanding_balance > 0 ? Math.min(25000, loan.outstanding_balance) : 0
  );
  const [reviewAction, setReviewAction] = useState('Extended Tenure');
  const [reviewNote, setReviewNote] = useState('');
  const [testRainMm, setTestRainMm] = useState(
    loan.policy ? Math.round(loan.policy.rainfall_threshold_mm * 0.65) : 320
  );
  const [busy, setBusy] = useState(false);

  if (!loan) return null;

  const copyHash = (h) => {
    navigator.clipboard?.writeText(h);
    onToast('Transaction hash copied to clipboard');
  };

  const runAction = async (fn) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      onToast(err.message || 'Action failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const paidPercent =
    loan.disbursed_amount > 0
      ? Math.round(((loan.disbursed_amount - loan.outstanding_balance) / loan.disbursed_amount) * 100)
      : 0;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.35rem' }}>
                {loan.loan_code}
              </h2>
              <span className={`badge ${statusBadgeClass(loan.status)}`}>{loan.status}</span>
              <span className={`badge ${riskBadgeClass(loan.risk_tier)}`}>{loan.risk_tier} Risk</span>
              {loan.insured ? (
                <span className="badge badge-success">
                  <ShieldCheck size={12} /> Insured
                </span>
              ) : (
                <span className="badge badge-neutral">
                  <ShieldOff size={12} /> Uninsured
                </span>
              )}
            </div>
            <p style={{ fontSize: '0.82rem', color: 'var(--ink-muted)', marginTop: 4 }}>
              {loan.farmer_name} · {loan.crop_type} · {loan.region} ({loan.season})
            </p>
          </div>
          <button className="modal-close" onClick={onClose} aria-label="Close modal">
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          {/* Core Loan Metrics */}
          <div className="grid-2" style={{ gap: 12, marginBottom: 18 }}>
            <div style={{ background: 'var(--bg-surface-alt)', border: '1px solid var(--border)', borderRadius: 12, padding: 14 }}>
              <div style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--ink-muted)', textTransform: 'uppercase' }}>Loan & Balance</div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, fontSize: '0.86rem' }}>
                <span>Requested / Principal</span>
                <strong className="mono">{formatINR(loan.loan_amount)}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4, fontSize: '0.86rem' }}>
                <span>Outstanding Balance</span>
                <strong className="mono" style={{ color: loan.outstanding_balance > 0 ? 'var(--accent-amber)' : 'var(--success)' }}>
                  {formatINR(loan.outstanding_balance)}
                </strong>
              </div>
              {loan.disbursed_amount > 0 && (
                <div style={{ marginTop: 10 }}>
                  <div className="progress-bar">
                    <div className="progress-fill" style={{ width: `${paidPercent}%` }} />
                  </div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--ink-muted)', marginTop: 4 }}>
                    {paidPercent}% repaid / covered
                  </div>
                </div>
              )}
            </div>

            <div style={{ background: 'var(--bg-surface-alt)', border: '1px solid var(--border)', borderRadius: 12, padding: 14 }}>
              <div style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--ink-muted)', textTransform: 'uppercase' }}>Farm Profile</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 8, fontSize: '0.82rem' }}>
                <div>Land: <strong>{loan.land_acres} ac</strong></div>
                <div>Irrigation: <strong>{loan.irrigation_type}</strong></div>
                <div>Income: <strong className="mono">{formatINR(loan.annual_income)}</strong></div>
                <div>Prior Debt: <strong className="mono">{formatINR(loan.existing_debt)}</strong></div>
                <div>Credit Score: <strong className="mono">{loan.repayment_score}</strong></div>
                <div>Crop: <strong>{loan.crop_type}</strong></div>
              </div>
            </div>
          </div>

          {loan.decision_reason && (
            <div className="alert alert-info" style={{ marginBottom: 16 }}>
              <div>
                <strong>Bank Decision Note ({loan.status}):</strong> {loan.decision_reason}
              </div>
            </div>
          )}

          {loan.needs_bank_review && loan.status === 'Approved' && (
            <div className="alert alert-warning" style={{ marginBottom: 16 }}>
              <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <strong>Bank Review Flagged ({loan.review_status}):</strong>{' '}
                {loan.review_note || 'Remaining balance requires officer review.'}
              </div>
            </div>
          )}

          {/* SHAP Explainable AI Section */}
          <div style={{ border: '1px solid var(--border)', borderRadius: 14, padding: 18, marginBottom: 18 }}>
            <ShapExplanation xai={loan.xai} />
          </div>

          {/* Insurance Policy Card */}
          <div style={{ border: '1px solid var(--border)', borderRadius: 14, padding: 18, marginBottom: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
              <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <ShieldCheck size={16} color="var(--success)" /> Insurance Policy & Weather Conditions
              </strong>
              {loan.policy && (
                <span className={`badge ${loan.policy.payout_executed ? 'badge-success' : 'badge-warning'}`}>
                  {loan.policy.eligibility_status}
                </span>
              )}
            </div>

            {loan.policy ? (
              <div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: 10, fontSize: '0.84rem', marginBottom: 10 }}>
                  <div><span style={{ color: 'var(--ink-muted)', display: 'block', fontSize: '0.73rem' }}>Policy ID</span><strong className="mono">{loan.policy.policy_code}</strong></div>
                  <div><span style={{ color: 'var(--ink-muted)', display: 'block', fontSize: '0.73rem' }}>Coverage Cap</span><strong className="mono">{formatINR(loan.policy.coverage_amount)}</strong></div>
                  <div><span style={{ color: 'var(--ink-muted)', display: 'block', fontSize: '0.73rem' }}>Premium (Demo)</span><strong className="mono">{formatINR(loan.policy.premium_amount)}</strong></div>
                  <div><span style={{ color: 'var(--ink-muted)', display: 'block', fontSize: '0.73rem' }}>Trigger Threshold</span><strong className="mono">&lt; {loan.policy.rainfall_threshold_mm} mm</strong></div>
                  <div><span style={{ color: 'var(--ink-muted)', display: 'block', fontSize: '0.73rem' }}>Observed Rainfall</span><strong className="mono">{loan.policy.observed_rainfall_mm != null ? `${loan.policy.observed_rainfall_mm} mm` : 'Pending'}</strong></div>
                  <div><span style={{ color: 'var(--ink-muted)', display: 'block', fontSize: '0.73rem' }}>Payout Executed</span><strong className="mono">{loan.policy.payout_executed ? formatINR(loan.policy.payout_amount) : 'No (Locked: Open)'}</strong></div>
                </div>
                <p style={{ fontSize: '0.8rem', color: 'var(--ink-secondary)', background: 'var(--bg-surface-alt)', padding: '10px 12px', borderRadius: 8 }}>
                  <strong>Conditions:</strong> {loan.policy.conditions_text}
                </p>
                {loan.policy.eligibility_reason && (
                  <p style={{ fontSize: '0.8rem', color: 'var(--ink-primary)', marginTop: 8 }}>
                    <strong>Latest Weather Check:</strong> {loan.policy.eligibility_reason}
                  </p>
                )}

                {userRole === 'insurance' && loan.status === 'Approved' && (
                  <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--border)', display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                    <div className="field" style={{ width: 170 }}>
                      <label>Observed Rain (mm)</label>
                      <input type="number" value={testRainMm} onChange={(e) => setTestRainMm(e.target.value)} min="0" max="2000" />
                    </div>
                    <button
                      className={`btn ${loan.policy.payout_executed ? 'btn-outline' : 'btn-amber'}`}
                      disabled={busy}
                      onClick={() => runAction(() => onTriggerPayout(loan.policy.policy_code, Number(testRainMm)))}
                    >
                      <CloudRain size={15} />
                      {loan.policy.payout_executed ? 'Test Duplicate Payout Block' : 'Evaluate & Execute Payout'}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div>
                <p style={{ fontSize: '0.84rem', color: 'var(--ink-secondary)', marginBottom: 10 }}>
                  This loan currently has <strong>no active weather insurance policy</strong>. If drought reduces crop yield, the full outstanding balance remains due for repayment or bank review.
                </p>
                {(userRole === 'farmer' || userRole === 'insurance') && loan.status === 'Approved' && loan.outstanding_balance > 0 && (
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                    <select value={selectedPlan} onChange={(e) => setSelectedPlan(e.target.value)} style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid var(--border-strong)' }}>
                      {Object.entries(insurancePlans || {}).map(([k, p]) => (
                        <option key={k} value={k}>{p.name}</option>
                      ))}
                    </select>
                    <button className="btn btn-success btn-sm" disabled={busy} onClick={() => runAction(() => onEnrollInsurance(loan.loan_code, selectedPlan))}>
                      Activate Optional Policy
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Bank Decision Panel */}
          {userRole === 'bank' && (loan.status === 'Pending' || loan.status === 'Hold' || loan.status === 'Rejected') && (
            <div style={{ border: '1.5px solid var(--bg-obsidian)', borderRadius: 14, padding: 18, marginBottom: 18, background: '#f4f7f5' }}>
              <strong style={{ display: 'block', marginBottom: 10 }}>Bank Officer Final Approval Decision</strong>
              <div className="field" style={{ marginBottom: 10 }}>
                <label>Recorded Decision Reason (audited on ledger)</label>
                <textarea rows={2} value={decisionReason} onChange={(e) => setDecisionReason(e.target.value)} />
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.84rem', marginBottom: 12, cursor: 'pointer' }}>
                <input type="checkbox" checked={activateIns} onChange={(e) => setActivateIns(e.target.checked)} />
                Activate optional weather insurance policy on approval
                {activateIns && (
                  <select value={selectedPlan} onChange={(e) => setSelectedPlan(e.target.value)} style={{ marginLeft: 6, padding: '4px 8px', borderRadius: 6, border: '1px solid var(--border-strong)' }}>
                    <option value="standard">Standard (60%)</option>
                    <option value="comprehensive">Comprehensive (85%)</option>
                  </select>
                )}
              </label>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className="btn btn-success" disabled={busy || !decisionReason.trim()} onClick={() => runAction(() => onDecide(loan.loan_code, { decision: 'Approved', reason: decisionReason, activate_insurance: activateIns, coverage_plan: activateIns ? selectedPlan : 'none' }))}>
                  <CheckCircle2 size={15} /> Approve & Disburse
                </button>
                <button className="btn btn-amber" disabled={busy || !decisionReason.trim()} onClick={() => runAction(() => onDecide(loan.loan_code, { decision: 'Hold', reason: decisionReason, activate_insurance: false }))}>
                  Hold Application
                </button>
                <button className="btn btn-danger" disabled={busy || !decisionReason.trim()} onClick={() => runAction(() => onDecide(loan.loan_code, { decision: 'Rejected', reason: decisionReason, activate_insurance: false }))}>
                  Reject Loan
                </button>
              </div>
            </div>
          )}

          {/* Bank Unpaid Balance Review Panel */}
          {userRole === 'bank' && loan.status === 'Approved' && loan.outstanding_balance > 0 && (
            <div style={{ border: '1px solid var(--border-strong)', borderRadius: 14, padding: 18, marginBottom: 18, background: 'var(--accent-amber-soft)' }}>
              <strong style={{ display: 'block', marginBottom: 10 }}>Log Bank Review for Unpaid / Shortfall Balance</strong>
              <div className="form-grid" style={{ marginBottom: 10 }}>
                <div className="field">
                  <label>Review Action</label>
                  <select value={reviewAction} onChange={(e) => setReviewAction(e.target.value)}>
                    <option value="Extended Tenure">Extended Tenure</option>
                    <option value="Restructured">Restructured</option>
                    <option value="Payment Reminder Sent">Payment Reminder Sent</option>
                    <option value="Marked Recovery">Marked Recovery</option>
                    <option value="Cleared Review">Cleared Review</option>
                  </select>
                </div>
                <div className="field">
                  <label>Review Note</label>
                  <input value={reviewNote} onChange={(e) => setReviewNote(e.target.value)} placeholder="e.g., Extended 6 months post-monsoon" />
                </div>
              </div>
              <button className="btn btn-primary btn-sm" disabled={busy || !reviewNote.trim()} onClick={() => runAction(() => onReview(loan.loan_code, { action: reviewAction, note: reviewNote }))}>
                Save Review Decision
              </button>
            </div>
          )}

          {/* Farmer Repayment Panel */}
          {(userRole === 'farmer' || userRole === 'bank') && loan.status === 'Approved' && loan.outstanding_balance > 0 && (
            <div style={{ border: '1px solid var(--border)', borderRadius: 14, padding: 18, marginBottom: 18, background: 'var(--bg-surface-alt)' }}>
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
                <Banknote size={16} color="var(--success)" /> Demo Loan Repayment (Closes loan when balance hits ₹0)
              </strong>
              <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                <div className="field" style={{ width: 190 }}>
                  <label>Amount (INR)</label>
                  <input type="number" min="1" max={loan.outstanding_balance} value={repayAmount} onChange={(e) => setRepayAmount(e.target.value)} />
                </div>
                <button className="btn btn-primary" disabled={busy || Number(repayAmount) <= 0} onClick={() => runAction(() => onRepay(loan.loan_code, Number(repayAmount)))}>
                  Record Repayment
                </button>
                <button className="btn btn-outline btn-sm" disabled={busy} onClick={() => setRepayAmount(loan.outstanding_balance)}>
                  Pay Full ({formatINR(loan.outstanding_balance)})
                </button>
              </div>
            </div>
          )}

          {/* Transaction / Repayment History */}
          <div>
            <strong style={{ display: 'block', marginBottom: 10, fontSize: '0.9rem' }}>
              Repayment & Payout History ({loan.repayments?.length || 0})
            </strong>
            {loan.repayments?.length > 0 ? (
              <div className="table-wrap" style={{ border: '1px solid var(--border)', borderRadius: 10 }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Source</th>
                      <th>Amount</th>
                      <th>Balance After</th>
                      <th>Tx Hash</th>
                      <th>Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loan.repayments.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <span className={`badge ${r.source.includes('Insurance') ? 'badge-warning' : 'badge-success'}`}>
                            {r.source}
                          </span>
                        </td>
                        <td className="mono"><strong>{formatINR(r.amount)}</strong></td>
                        <td className="mono">{formatINR(r.balance_after)}</td>
                        <td className="mono" style={{ fontSize: '0.76rem' }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                            {formatShortHash(r.tx_hash)}
                            <button onClick={() => copyHash(r.tx_hash)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-muted)', padding: 0 }} title="Copy full hash">
                              <Copy size={12} />
                            </button>
                          </span>
                        </td>
                        <td style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>{formatDate(r.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p style={{ fontSize: '0.83rem', color: 'var(--ink-muted)' }}>No repayments or insurance payouts recorded yet.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
