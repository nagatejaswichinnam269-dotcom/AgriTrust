import React from 'react';
import { TrendingUp, TrendingDown, BrainCircuit } from 'lucide-react';
import { riskBadgeClass } from '../utils/format';

export default function ShapExplanation({ xai, compact = false }) {
  if (!xai) return null;

  const contributions = xai.contributions || [];
  const visible = compact ? contributions.slice(0, 6) : contributions;
  const maxAbs = Math.max(8, ...visible.map((c) => Math.abs(c.shap_value || 0)));

  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 12,
          marginBottom: 14,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: 12,
              background: xai.risk_tier === 'High' ? 'var(--danger-bg)' : xai.risk_tier === 'Medium' ? 'var(--warning-bg)' : 'var(--success-bg)',
              color: xai.risk_tier === 'High' ? 'var(--danger)' : xai.risk_tier === 'Medium' ? 'var(--warning)' : 'var(--success)',
              display: 'grid',
              placeItems: 'center',
              fontWeight: 800,
              fontSize: '1.05rem',
            }}
            className="mono"
          >
            {Math.round(xai.risk_score)}
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <strong style={{ fontSize: '1.02rem' }}>Risk Score: {xai.risk_score}%</strong>
              <span className={`badge ${riskBadgeClass(xai.risk_tier)}`}>{xai.risk_tier} Risk</span>
            </div>
            <div style={{ fontSize: '0.78rem', color: 'var(--ink-muted)', display: 'flex', alignItems: 'center', gap: 5 }}>
              <BrainCircuit size={13} />
              {xai.model_type} · {xai.xai_engine} · Base {xai.base_risk_score}%
            </div>
          </div>
        </div>
      </div>

      <div
        className={`alert ${xai.risk_tier === 'High' ? 'alert-danger' : xai.risk_tier === 'Medium' ? 'alert-warning' : 'alert-success'}`}
        style={{ marginBottom: 16 }}
      >
        <div>
          <strong>Bank Guidance:</strong> {xai.recommendation}
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: '0.73rem',
          fontWeight: 700,
          color: 'var(--ink-muted)',
          marginBottom: 6,
          padding: '0 2px',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--success)' }}>
          <TrendingDown size={13} /> Lowers Default Risk
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--danger)' }}>
          Raises Default Risk <TrendingUp size={13} />
        </span>
      </div>

      <div>
        {visible.map((c) => {
          const pct = Math.min(48, (Math.abs(c.shap_value) / maxAbs) * 48);
          const isPos = c.shap_value >= 0;
          return (
            <div className="shap-row" key={c.feature} title={c.reason}>
              <div className="shap-label">
                {c.label}
                <span>{c.display_value}</span>
              </div>
              <div className="shap-track">
                <div className="shap-midline" />
                <div
                  className={`shap-bar ${isPos ? 'pos' : 'neg'}`}
                  style={
                    isPos
                      ? { left: '50%', width: `${Math.max(2, pct)}%` }
                      : { right: '50%', width: `${Math.max(2, pct)}%` }
                  }
                />
              </div>
              <div className={`shap-val ${isPos ? 'pos' : 'neg'}`}>
                {isPos ? '+' : ''}
                {c.shap_value.toFixed(1)} pts
              </div>
            </div>
          );
        })}
      </div>

      {xai.summary_points?.length > 0 && !compact && (
        <div
          style={{
            marginTop: 16,
            padding: '14px 16px',
            background: 'var(--bg-surface-alt)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius-md)',
          }}
        >
          <div style={{ fontSize: '0.78rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--ink-secondary)', marginBottom: 8 }}>
            Plain-Language Risk Drivers
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.84rem', color: 'var(--ink-primary)', display: 'grid', gap: 5 }}>
            {xai.summary_points.map((pt, i) => (
              <li key={i}>{pt}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
