import React from 'react';
import { Copy, Link2, Shield } from 'lucide-react';
import { formatDate, formatINR, formatShortHash } from '../utils/format';

function eventBadge(type) {
  if (type.includes('PAYOUT')) return 'badge-warning';
  if (type.includes('APPROVED') || type.includes('CLOSED') || type.includes('REPAYMENT')) return 'badge-success';
  if (type.includes('REJECTED')) return 'badge-danger';
  if (type.includes('POLICY')) return 'badge-info';
  return 'badge-neutral';
}

export default function LedgerTable({ ledger, onToast }) {
  const events = ledger?.events || [];
  const bc = ledger?.blockchain || {};

  const copy = (h) => {
    navigator.clipboard?.writeText(h);
    onToast('Tx hash copied');
  };

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <div className="card-title">
            <Link2 size={18} color="var(--accent-amber)" /> Auditable Blockchain Ledger
          </div>
          <div className="card-subtitle">
            {bc.connected_onchain
              ? `Live Hardhat Smart Contract · ${bc.contract_address}`
              : 'SHA-256 Hash-Chained Audit Ledger (connect local Hardhat node for live EVM receipts)'}
          </div>
        </div>
        <span className={`badge ${bc.connected_onchain ? 'badge-success' : 'badge-warning'}`}>
          <Shield size={12} />
          {bc.connected_onchain ? 'Hardhat On-Chain' : 'Hash-Chain Mode'}
        </span>
      </div>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Block</th>
              <th>Event</th>
              <th>Entity</th>
              <th>Amount</th>
              <th>Note</th>
              <th>Tx Hash</th>
              <th>Timestamp</th>
            </tr>
          </thead>
          <tbody>
            {events.map((ev) => (
              <tr key={ev.id}>
                <td className="mono">#{ev.block_number}</td>
                <td>
                  <span className={`badge ${eventBadge(ev.event_type)}`}>
                    {ev.event_type.replace(/_/g, ' ')}
                  </span>
                </td>
                <td className="mono"><strong>{ev.entity_code}</strong></td>
                <td className="mono">{ev.amount > 0 ? formatINR(ev.amount) : '—'}</td>
                <td style={{ maxWidth: 260, fontSize: '0.8rem', color: 'var(--ink-secondary)' }}>{ev.note}</td>
                <td className="mono" style={{ fontSize: '0.76rem' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    {formatShortHash(ev.tx_hash)}
                    <button
                      onClick={() => copy(ev.tx_hash)}
                      style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-muted)', padding: 0 }}
                    >
                      <Copy size={12} />
                    </button>
                  </span>
                </td>
                <td style={{ fontSize: '0.76rem', color: 'var(--ink-muted)', whiteSpace: 'nowrap' }}>{formatDate(ev.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
