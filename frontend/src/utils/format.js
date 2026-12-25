export function formatINR(amount) {
  const num = Number(amount || 0);
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(num);
}

export function formatShortHash(hash) {
  if (!hash) return '—';
  const s = String(hash);
  if (s.length <= 16) return s;
  return `${s.slice(0, 10)}…${s.slice(-6)}`;
}

export function formatDate(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function riskBadgeClass(tier) {
  if (tier === 'Low') return 'badge-success';
  if (tier === 'Medium') return 'badge-warning';
  return 'badge-danger';
}

export function statusBadgeClass(status) {
  switch (status) {
    case 'Approved':
      return 'badge-info';
    case 'Closed':
      return 'badge-success';
    case 'Hold':
      return 'badge-warning';
    case 'Rejected':
      return 'badge-danger';
    default:
      return 'badge-neutral';
  }
}

export function severityBadgeClass(sev) {
  if (!sev) return 'badge-neutral';
  if (sev.includes('Severe')) return 'badge-danger';
  if (sev.includes('Moderate') || sev.includes('Below')) return 'badge-warning';
  return 'badge-success';
}

export function initials(name) {
  if (!name) return 'AT';
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
}
