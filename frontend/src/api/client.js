import demoSeed from '../data/demoSeed.json';

const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const TOKEN_KEY = 'agritrust_token';
const DEMO_STORE_KEY = 'agritrust_demo_state_v1';

let backendMode = null; // 'live' | 'demo'

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function nowIso() {
  return new Date().toISOString();
}

async function sha256Hex(str) {
  try {
    const buf = new TextEncoder().encode(str);
    const hash = await crypto.subtle.digest('SHA-256', buf);
    return (
      '0x' +
      Array.from(new Uint8Array(hash))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
    );
  } catch {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return '0x' + Math.abs(h).toString(16).padStart(16, '0').repeat(4).slice(0, 64);
  }
}

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export function getBackendMode() {
  return backendMode || 'demo';
}

export async function detectBackendMode() {
  if (import.meta.env.VITE_FORCE_DEMO === 'true') {
    backendMode = 'demo';
    return backendMode;
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1600);
    const res = await fetch(`${API_BASE}/api/health`, { signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) {
      const json = await res.json();
      if (json && json.service === 'AgriTrust API') {
        backendMode = 'live';
        return backendMode;
      }
    }
  } catch {
    // Fallback to transparent standalone demo mode for GitHub Pages static hosting
  }
  backendMode = 'demo';
  return backendMode;
}

// =========================================================================
// Client-side Standalone Demo Engine (for GitHub Pages static shareable URL)
// =========================================================================

function loadDemoState() {
  try {
    const raw = localStorage.getItem(DEMO_STORE_KEY);
    if (raw) {
      return JSON.parse(raw);
    }
  } catch {
    // ignore corrupted storage
  }
  const fresh = clone(demoSeed);
  // Add passwords solely for local demo sign-in check
  fresh.passwords = {
    'farmer@agritrust.demo': 'farmer123',
    'ananya@agritrust.demo': 'farmer123',
    'gurpreet@agritrust.demo': 'farmer123',
    'lakshmi@agritrust.demo': 'farmer123',
    'bank@agritrust.demo': 'bank123',
    'insurance@agritrust.demo': 'insure123',
  };
  saveDemoState(fresh);
  return fresh;
}

function saveDemoState(state) {
  localStorage.setItem(DEMO_STORE_KEY, JSON.stringify(state));
}

export function resetDemoState() {
  localStorage.removeItem(DEMO_STORE_KEY);
  return loadDemoState();
}

function demoBaseline(region, season) {
  const list = demoSeed.meta.region_baselines;
  const exact = list.find((b) => b.region === region && b.season === season);
  if (exact) return exact;
  const byRegion = list.find((b) => b.region === region);
  if (byRegion) {
    const f = season.includes('Rabi') ? 0.62 : 1.0;
    return {
      region,
      season,
      historical_avg_mm: Math.round(byRegion.historical_avg_mm * f * 10) / 10,
      default_threshold_mm: Math.round(byRegion.default_threshold_mm * f * 10) / 10,
      drought_warning_mm: Math.round(byRegion.drought_warning_mm * f * 10) / 10,
      station_id: byRegion.station_id,
    };
  }
  return {
    region,
    season,
    historical_avg_mm: season.includes('Rabi') ? 410 : 650,
    default_threshold_mm: season.includes('Rabi') ? 280 : 440,
    drought_warning_mm: season.includes('Rabi') ? 335 : 520,
    station_id: 'IMD-SIM-0001',
  };
}

function demoClassifySeverity(actual, hist, thresh) {
  if (actual < thresh * 0.72) return 'Severe Deficit';
  if (actual < thresh) return 'Moderate Deficit';
  if (actual < hist * 0.85) return 'Below Average';
  if (actual > hist * 1.18) return 'Above Normal';
  return 'Normal';
}

function demoCalcPayout(observedMm, thresholdMm, coverageAmount, outstandingBalance) {
  if (outstandingBalance <= 0) {
    return {
      eligible: false,
      reason: 'Loan balance is already zero (closed).',
      shortfall_mm: 0,
      shortfall_pct: 0,
      tier_rate: 0,
      calculated_amount: 0,
    };
  }
  if (observedMm >= thresholdMm) {
    return {
      eligible: false,
      reason: `Observed rainfall (${observedMm.toFixed(1)} mm) met or exceeded policy threshold (${thresholdMm.toFixed(1)} mm). No payout triggered.`,
      shortfall_mm: 0,
      shortfall_pct: 0,
      tier_rate: 0,
      calculated_amount: 0,
    };
  }
  const shortfallMm = Math.round((thresholdMm - observedMm) * 10) / 10;
  const shortfallPct = Math.round((shortfallMm / thresholdMm) * 1000) / 10;
  let tierRate = 0.4;
  let tierLabel = 'Early Deficit Trigger (40% of insured cover)';
  if (shortfallPct >= 35) {
    tierRate = 1.0;
    tierLabel = 'Severe Trigger (100% of insured cover)';
  } else if (shortfallPct >= 20) {
    tierRate = 0.7;
    tierLabel = 'Moderate Trigger (70% of insured cover)';
  }
  const raw = Math.round(coverageAmount * tierRate);
  const capped = Math.min(raw, coverageAmount, outstandingBalance);
  return {
    eligible: true,
    reason: `Observed rainfall (${observedMm.toFixed(1)} mm) is ${shortfallMm.toFixed(1)} mm (${shortfallPct.toFixed(1)}%) below policy threshold (${thresholdMm.toFixed(1)} mm). ${tierLabel}.`,
    shortfall_mm: shortfallMm,
    shortfall_pct: shortfallPct,
    tier_rate: tierRate,
    calculated_amount: capped,
  };
}

function demoAssessRisk(app) {
  // Mirrors backend/ml/train_model.py feature log-odds & SHAP attribution style
  const cropMap = demoSeed.meta.crop_risk_map;
  const irrMap = demoSeed.meta.irrigation_map;
  const regMap = demoSeed.meta.region_volatility_map;
  const labels = demoSeed.meta.model_metrics.feature_labels;

  const incomeL = Math.max(Number(app.annual_income) / 100000, 0.2);
  const debtL = Math.max(Number(app.existing_debt) / 100000, 0);
  const loanL = Math.max(Number(app.loan_amount) / 100000, 0.1);
  const acres = Number(app.land_acres);
  const lti = loanL / incomeL;
  const dti = debtL / incomeL;
  const irr = irrMap[app.irrigation_type] ?? 2;
  const cropV = cropMap[app.crop_type] ?? 0.48;
  const regV = regMap[app.region] ?? 0.5;
  const score = Number(app.repayment_score ?? 680);

  const baseProb = demoSeed.meta.model_metrics.base_probability || 0.255;
  const rawLogit =
    -1.08 +
    1.55 * (lti - 0.55) +
    2.05 * (dti - 0.35) +
    0.58 * (irr - 1.2) +
    1.65 * (cropV - 0.42) +
    1.45 * (regV - 0.45) -
    0.0085 * (score - 660) -
    0.07 * (acres - 4.5);

  const prob = 1 / (1 + Math.exp(-rawLogit));
  const riskScore = Math.round(Math.min(97, Math.max(4, prob * 100)) * 10) / 10;
  const tier = riskScore < 36 ? 'Low' : riskScore < 64 ? 'Medium' : 'High';
  const rec =
    tier === 'Low'
      ? 'Strong repayment capacity. Suitable for standard approval.'
      : tier === 'Medium'
        ? 'Moderate risk drivers present. Recommend approval with weather insurance.'
        : 'Elevated default probability. Bank officer review, collateral, or insurance advised.';

  const parts = [
    ['loan_to_income_ratio', lti, (lti - 0.55) * 18.0, `${lti.toFixed(2)}x`],
    ['debt_to_income_ratio', dti, (dti - 0.35) * 24.0, `${Math.round(dti * 100)}%`],
    ['irrigation_risk_code', irr, (irr - 1.2) * 7.2, app.irrigation_type],
    ['historical_repayment_score', score, -(score - 660) * 0.11, `${Math.round(score)} / 900`],
    ['crop_volatility_index', cropV, (cropV - 0.42) * 20.0, `${app.crop_type} (${cropV.toFixed(2)})`],
    ['region_rainfall_risk', regV, (regV - 0.45) * 18.5, `${app.region} (${regV.toFixed(2)})`],
    ['land_acres', acres, -(acres - 4.5) * 0.95, `${acres.toFixed(1)} acres`],
    ['annual_income_lakhs', incomeL, -(incomeL - 3.2) * 1.4, `₹${incomeL.toFixed(2)}L`],
    ['existing_debt_lakhs', debtL, (debtL - 0.9) * 1.8, `₹${debtL.toFixed(2)}L`],
    ['loan_amount_lakhs', loanL, (loanL - 1.5) * 1.3, `₹${loanL.toFixed(2)}L`],
  ];

  // Normalize contributions so they sum cleanly to (riskScore - baseRiskScore)
  const baseRisk = Math.round(baseProb * 1000) / 10;
  const rawSum = parts.reduce((acc, p) => acc + p[2], 0);
  const targetDiff = riskScore - baseRisk;
  const scale = Math.abs(rawSum) > 0.1 ? targetDiff / rawSum : 1;

  const contributions = parts
    .map(([feature, rawVal, imp, displayValue]) => {
      const shapVal = Math.round(Math.max(-28, Math.min(28, imp * (scale > 0 ? Math.min(scale, 1.8) : 0.7))) * 100) / 100;
      const sign = shapVal >= 0 ? 'raises' : 'lowers';
      return {
        feature,
        label: labels[feature] || feature,
        raw_value: rawVal,
        display_value: displayValue,
        shap_value: shapVal,
        direction: shapVal >= 0 ? 'increases_risk' : 'reduces_risk',
        reason: `${labels[feature] || feature} (${displayValue}) ${sign} risk by ${Math.abs(shapVal).toFixed(1)} pts.`,
      };
    })
    .sort((a, b) => Math.abs(b.shap_value) - Math.abs(a.shap_value));

  return {
    risk_score: riskScore,
    risk_probability: Math.round((riskScore / 100) * 10000) / 10000,
    risk_tier: tier,
    base_risk_score: baseRisk,
    recommendation: rec,
    model_type: 'RandomForestClassifier (Mirrored Demo Estimator)',
    xai_engine: 'SHAP Feature Attribution (Preview Mode)',
    contributions,
    top_risk_factors: contributions.filter((c) => c.shap_value > 0).slice(0, 3),
    top_protective_factors: contributions.filter((c) => c.shap_value < 0).slice(0, 3),
    summary_points: contributions.slice(0, 4).map((c) => c.reason),
  };
}

async function appendDemoEvent(state, entityCode, eventType, amount, note, actor) {
  const prev = state.ledger_events[0]?.tx_hash || '0x' + '0'.repeat(64);
  const blockNum = (state.ledger_events[0]?.block_number || 0) + 1;
  const created_at = nowIso();
  const tx_hash = await sha256Hex(`${prev}|${blockNum}|${entityCode}|${eventType}|${amount}|${note}|${actor}|${created_at}`);
  const ev = {
    id: state.ledger_events.length + 1,
    entity_code: entityCode,
    event_type: eventType,
    amount: Number(amount),
    note,
    actor,
    tx_hash,
    block_number: blockNum,
    chain_mode: 'local_hash_chain',
    created_at,
  };
  state.ledger_events.unshift(ev);
  return ev;
}

function getDemoUser() {
  const tok = getToken();
  if (!tok || !tok.startsWith('demo:')) return null;
  const email = tok.slice(5);
  const state = loadDemoState();
  return state.users.find((u) => u.email === email) || null;
}

function demoActivatePolicy(state, loan, planKey) {
  if (!planKey || planKey === 'none' || loan.policy) return null;
  const plan = demoSeed.meta.insurance_plans[planKey];
  if (!plan) return null;
  const base = demoBaseline(loan.region, loan.season);
  const coverage = Math.round(loan.loan_amount * plan.coverage_ratio);
  const premium = Math.round(loan.loan_amount * plan.premium_rate);
  const threshold = Math.round(base.default_threshold_mm * plan.threshold_factor * 10) / 10;
  const policyCode = `POL-${loan.loan_code.split('-').pop()}`;

  const policy = {
    id: Date.now(),
    policy_code: policyCode,
    loan_code: loan.loan_code,
    farmer_id: loan.farmer_id,
    plan_name: plan.name,
    region: loan.region,
    season: loan.season,
    coverage_amount: coverage,
    premium_amount: premium,
    rainfall_threshold_mm: threshold,
    conditions_text: plan.conditions,
    active: true,
    payout_executed: false,
    payout_amount: 0,
    observed_rainfall_mm: null,
    eligibility_status: 'Awaiting Verification',
    eligibility_reason: '',
    verified_at: null,
    created_at: nowIso(),
  };
  loan.policy = policy;
  loan.insured = true;
  loan.wants_insurance = true;
  loan.coverage_plan = planKey;
  state.insurance_fund.total_premiums_collected += premium;
  state.insurance_fund.updated_at = nowIso();
  return policy;
}

async function demoExecutePayout(state, loan, observedMm, actor) {
  const pol = loan.policy;
  if (!pol) throw new Error('Policy not found.');
  if (pol.payout_executed) {
    const err = new Error(`Duplicate payout blocked: Policy ${pol.policy_code} has already received a payout for ${pol.season}.`);
    err.status = 409;
    throw err;
  }
  if (loan.status !== 'Approved') {
    throw new Error('Associated loan is not disbursed/active.');
  }
  const calc = demoCalcPayout(observedMm, pol.rainfall_threshold_mm, pol.coverage_amount, loan.outstanding_balance);
  const now = nowIso();
  if (!calc.eligible) {
    pol.observed_rainfall_mm = observedMm;
    pol.eligibility_status = 'Not Eligible';
    pol.eligibility_reason = calc.reason;
    pol.verified_at = now;
    return { policy_code: pol.policy_code, loan_code: loan.loan_code, paid: false, ...calc };
  }
  if (state.insurance_fund.current_balance < calc.calculated_amount) {
    throw new Error('Insufficient balance in demo insurance fund.');
  }
  const amt = calc.calculated_amount;
  const balBefore = loan.outstanding_balance;
  const balAfter = Math.max(0, Math.round((balBefore - amt) * 100) / 100);
  const closed = balAfter === 0;
  const ev = await appendDemoEvent(state, pol.policy_code, 'WEATHER_PAYOUT_EXECUTED', amt, calc.reason, actor);

  pol.payout_executed = true;
  pol.payout_amount = amt;
  pol.observed_rainfall_mm = observedMm;
  pol.eligibility_status = 'Paid Out';
  pol.eligibility_reason = calc.reason;
  pol.verified_at = now;

  loan.outstanding_balance = balAfter;
  loan.status = closed ? 'Closed' : 'Approved';
  loan.needs_bank_review = !closed;
  loan.review_status = closed ? 'Resolved' : 'Pending Review';
  loan.review_note = closed
    ? 'Loan fully repaid by insurance payout and closed.'
    : `Insurance paid ₹${amt.toLocaleString('en-IN')}; ₹${balAfter.toLocaleString('en-IN')} shortfall remains for bank review.`;
  loan.updated_at = now;
  loan.repayments.unshift({
    id: Date.now(),
    loan_code: loan.loan_code,
    amount: amt,
    source: 'Insurance Payout',
    balance_before: balBefore,
    balance_after: balAfter,
    note: `Weather-triggered payout (${pol.policy_code})`,
    tx_hash: ev.tx_hash,
    created_at: now,
  });

  state.payouts.unshift({
    id: Date.now(),
    policy_code: pol.policy_code,
    loan_code: loan.loan_code,
    farmer_name: loan.farmer_name,
    region: pol.region,
    season: pol.season,
    observed_rainfall_mm: observedMm,
    threshold_mm: pol.rainfall_threshold_mm,
    shortfall_pct: calc.shortfall_pct,
    amount: amt,
    balance_before: balBefore,
    balance_after: balAfter,
    tx_hash: ev.tx_hash,
    executed_by: actor,
    executed_at: now,
  });

  state.insurance_fund.current_balance -= amt;
  state.insurance_fund.total_paid_out += amt;
  state.insurance_fund.updated_at = now;

  return {
    policy_code: pol.policy_code,
    loan_code: loan.loan_code,
    paid: true,
    payout_amount: amt,
    balance_before: balBefore,
    balance_after: balAfter,
    loan_closed: closed,
    tx_hash: ev.tx_hash,
    chain_mode: ev.chain_mode,
    ...calc,
  };
}

// =========================================================================
// Unified API Functions (Live FastAPI or Transparent GitHub Demo Mode)
// =========================================================================

async function liveFetch(path, options = {}) {
  const token = getToken();
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { detail: text };
  }
  if (!res.ok) {
    const err = new Error(data?.detail || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  async getMeta() {
    if (getBackendMode() === 'live') return liveFetch('/api/meta');
    return {
      ...demoSeed.meta,
      blockchain: { mode: 'local_hash_chain', connected_onchain: false, contract_address: null, chain_id: null },
      demo_accounts: [
        { role: 'farmer', email: 'farmer@agritrust.demo', password: 'farmer123', name: 'Ravi Deshmukh' },
        { role: 'bank', email: 'bank@agritrust.demo', password: 'bank123', name: 'Priya Kulkarni' },
        { role: 'insurance', email: 'insurance@agritrust.demo', password: 'insure123', name: 'Vikram Nair' },
      ],
    };
  },

  async login(email, password) {
    if (getBackendMode() === 'live') {
      const data = await liveFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setToken(data.access_token);
      return data.user;
    }
    const state = loadDemoState();
    const em = email.trim().toLowerCase();
    const user = state.users.find((u) => u.email === em);
    if (!user || (state.passwords[em] && state.passwords[em] !== password)) {
      throw new Error('Invalid email or password.');
    }
    setToken(`demo:${user.email}`);
    return user;
  },

  async register(payload) {
    if (getBackendMode() === 'live') {
      const data = await liveFetch('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setToken(data.access_token);
      return data.user;
    }
    const state = loadDemoState();
    const em = payload.email.trim().toLowerCase();
    if (state.users.some((u) => u.email === em)) {
      throw new Error('An account with this email already exists.');
    }
    const user = {
      id: state.users.length + 1,
      name: payload.name.trim(),
      email: em,
      role: payload.role,
      region: payload.region,
      phone: payload.phone || '',
    };
    state.users.push(user);
    state.passwords[em] = payload.password;
    saveDemoState(state);
    setToken(`demo:${user.email}`);
    return user;
  },

  async me() {
    if (getBackendMode() === 'live') return liveFetch('/api/auth/me');
    const u = getDemoUser();
    if (!u) throw new Error('Not signed in');
    return u;
  },

  async getSummary() {
    if (getBackendMode() === 'live') return liveFetch('/api/dashboard/summary');
    const state = loadDemoState();
    const riskDist = { Low: 0, Medium: 0, High: 0 };
    const statusDist = { Pending: 0, Approved: 0, Hold: 0, Rejected: 0, Closed: 0 };
    let totalDisbursed = 0;
    let totalOutstanding = 0;
    let activePolicies = 0;
    let reservedLiability = 0;
    let needsReview = 0;
    for (const l of state.loans) {
      riskDist[l.risk_tier] = (riskDist[l.risk_tier] || 0) + 1;
      statusDist[l.status] = (statusDist[l.status] || 0) + 1;
      totalDisbursed += Number(l.disbursed_amount || 0);
      totalOutstanding += Number(l.outstanding_balance || 0);
      if (l.needs_bank_review && l.status === 'Approved') needsReview += 1;
      if (l.policy?.active) {
        activePolicies += 1;
        if (!l.policy.payout_executed) reservedLiability += Number(l.policy.coverage_amount || 0);
      }
    }
    return {
      total_loans: state.loans.length,
      total_disbursed: totalDisbursed,
      total_outstanding: totalOutstanding,
      total_repaid: Math.max(0, totalDisbursed - totalOutstanding),
      risk_distribution: riskDist,
      status_distribution: statusDist,
      needs_review_count: needsReview,
      active_policies: activePolicies,
      reserved_liability: reservedLiability,
      payout_count: state.payouts.length,
      ledger_event_count: state.ledger_events.length,
      insurance_fund: state.insurance_fund,
      blockchain: { mode: 'local_hash_chain', connected_onchain: false },
    };
  },

  async getLoans() {
    if (getBackendMode() === 'live') return liveFetch('/api/loans');
    const user = getDemoUser();
    const state = loadDemoState();
    if (user?.role === 'farmer') {
      return state.loans.filter((l) => l.farmer_email === user.email || l.farmer_id === user.id);
    }
    return state.loans;
  },

  async previewRisk(payload) {
    if (getBackendMode() === 'live') {
      return liveFetch('/api/loans/preview-risk', { method: 'POST', body: JSON.stringify(payload) });
    }
    return demoAssessRisk(payload);
  },

  async createLoan(payload) {
    if (getBackendMode() === 'live') {
      return liveFetch('/api/loans', { method: 'POST', body: JSON.stringify(payload) });
    }
    const user = getDemoUser();
    const state = loadDemoState();
    const xai = demoAssessRisk(payload);
    const maxNum = state.loans.reduce((m, l) => Math.max(m, Number(l.loan_code.split('-').pop()) || 100), 100);
    const loanCode = `LN-2026-${maxNum + 1}`;
    const planKey = payload.wants_insurance ? payload.coverage_plan : 'none';
    const now = nowIso();
    const loan = {
      id: Date.now(),
      loan_code: loanCode,
      farmer_id: user.id,
      farmer_name: user.name,
      farmer_email: user.email,
      farmer_phone: user.phone || '',
      crop_type: payload.crop_type,
      region: payload.region,
      season: payload.season,
      land_acres: Number(payload.land_acres),
      annual_income: Number(payload.annual_income),
      existing_debt: Number(payload.existing_debt),
      irrigation_type: payload.irrigation_type,
      repayment_score: Number(payload.repayment_score),
      loan_amount: Number(payload.loan_amount),
      disbursed_amount: 0,
      outstanding_balance: 0,
      status: 'Pending',
      decision_reason: '',
      decided_by: '',
      insured: false,
      wants_insurance: planKey !== 'none',
      coverage_plan: planKey,
      risk_score: xai.risk_score,
      risk_tier: xai.risk_tier,
      needs_bank_review: false,
      review_status: 'None',
      review_note: '',
      created_at: now,
      updated_at: now,
      xai,
      policy: null,
      repayments: [],
      bank_reviews: [],
    };
    state.loans.unshift(loan);
    await appendDemoEvent(state, loanCode, 'LOAN_SUBMITTED', loan.loan_amount, `Risk: ${loan.risk_tier} (${loan.risk_score}%)`, user.email);
    saveDemoState(state);
    return loan;
  },

  async decideLoan(loanCode, payload) {
    if (getBackendMode() === 'live') {
      return liveFetch(`/api/loans/${loanCode}/decision`, { method: 'POST', body: JSON.stringify(payload) });
    }
    const user = getDemoUser();
    const state = loadDemoState();
    const loan = state.loans.find((l) => l.loan_code === loanCode);
    if (!loan) throw new Error('Loan not found.');
    loan.status = payload.decision;
    loan.decision_reason = payload.reason;
    loan.decided_by = user.email;
    loan.updated_at = nowIso();
    if (payload.decision === 'Approved') {
      loan.disbursed_amount = loan.loan_amount;
      loan.outstanding_balance = loan.loan_amount;
    }
    const evType =
      payload.decision === 'Approved'
        ? 'LOAN_APPROVED_DISBURSED'
        : payload.decision === 'Hold'
          ? 'LOAN_HELD'
          : 'LOAN_REJECTED';
    await appendDemoEvent(state, loanCode, evType, loan.loan_amount, payload.reason, user.email);
    if (payload.decision === 'Approved' && payload.activate_insurance) {
      const planKey = payload.coverage_plan || loan.coverage_plan;
      const pol = demoActivatePolicy(state, loan, planKey);
      if (pol) {
        await appendDemoEvent(
          state,
          pol.policy_code,
          'POLICY_REGISTERED',
          pol.coverage_amount,
          `Linked to ${loanCode} | ${loan.region}, ${loan.season} | Trigger < ${pol.rainfall_threshold_mm} mm`,
          user.email
        );
      }
    }
    saveDemoState(state);
    return loan;
  },

  async reviewLoan(loanCode, payload) {
    if (getBackendMode() === 'live') {
      return liveFetch(`/api/loans/${loanCode}/review`, { method: 'POST', body: JSON.stringify(payload) });
    }
    const user = getDemoUser();
    const state = loadDemoState();
    const loan = state.loans.find((l) => l.loan_code === loanCode);
    if (!loan) throw new Error('Loan not found.');
    const resolved = payload.action === 'Cleared Review';
    const rev = {
      id: Date.now(),
      loan_code: loanCode,
      action: payload.action,
      note: payload.note,
      reviewed_by: user.email,
      created_at: nowIso(),
    };
    loan.bank_reviews.unshift(rev);
    loan.needs_bank_review = !resolved;
    loan.review_status = resolved ? 'Resolved' : payload.action;
    loan.review_note = payload.note;
    loan.updated_at = nowIso();
    await appendDemoEvent(
      state,
      loanCode,
      `BANK_REVIEW_${payload.action.toUpperCase().replace(/\s+/g, '_')}`,
      loan.outstanding_balance,
      payload.note,
      user.email
    );
    saveDemoState(state);
    return loan;
  },

  async enrollInsurance(loanCode, plan) {
    if (getBackendMode() === 'live') {
      return liveFetch(`/api/loans/${loanCode}/enroll-insurance`, { method: 'POST', body: JSON.stringify({ plan }) });
    }
    const user = getDemoUser();
    const state = loadDemoState();
    const loan = state.loans.find((l) => l.loan_code === loanCode);
    if (!loan) throw new Error('Loan not found.');
    if (loan.status !== 'Approved') throw new Error('Insurance can only be activated for approved loans.');
    const pol = demoActivatePolicy(state, loan, plan);
    if (pol) {
      await appendDemoEvent(
        state,
        pol.policy_code,
        'POLICY_REGISTERED',
        pol.coverage_amount,
        `Linked to ${loanCode} | ${loan.region}, ${loan.season} | Trigger < ${pol.rainfall_threshold_mm} mm`,
        user.email
      );
    }
    saveDemoState(state);
    return loan;
  },

  async repayLoan(loanCode, amount, note) {
    if (getBackendMode() === 'live') {
      return liveFetch(`/api/loans/${loanCode}/repay`, { method: 'POST', body: JSON.stringify({ amount, note }) });
    }
    const user = getDemoUser();
    const state = loadDemoState();
    const loan = state.loans.find((l) => l.loan_code === loanCode);
    if (!loan || loan.status !== 'Approved') throw new Error('Loan has no active balance.');
    const balBefore = loan.outstanding_balance;
    const applied = Math.min(Number(amount), balBefore);
    const balAfter = Math.max(0, Math.round((balBefore - applied) * 100) / 100);
    const closed = balAfter === 0;
    const ev = await appendDemoEvent(state, loanCode, closed ? 'LOAN_CLOSED' : 'REPAYMENT_RECORDED', applied, note, user.email);
    loan.outstanding_balance = balAfter;
    loan.status = closed ? 'Closed' : 'Approved';
    if (closed) {
      loan.needs_bank_review = false;
      loan.review_status = 'Resolved';
    }
    loan.repayments.unshift({
      id: Date.now(),
      loan_code: loanCode,
      amount: applied,
      source: 'Farmer Repayment',
      balance_before: balBefore,
      balance_after: balAfter,
      note,
      tx_hash: ev.tx_hash,
      created_at: nowIso(),
    });
    saveDemoState(state);
    return loan;
  },

  async getPolicies() {
    if (getBackendMode() === 'live') return liveFetch('/api/policies');
    const user = getDemoUser();
    const state = loadDemoState();
    return state.loans
      .filter((l) => l.policy && (user?.role !== 'farmer' || l.farmer_email === user.email))
      .map((l) => ({
        ...l.policy,
        outstanding_balance: l.outstanding_balance,
        loan_amount: l.loan_amount,
        loan_status: l.status,
        crop_type: l.crop_type,
        farmer_name: l.farmer_name,
      }));
  },

  async getWeatherReadings() {
    if (getBackendMode() === 'live') return liveFetch('/api/weather/readings');
    return loadDemoState().weather_readings;
  },

  async verifyWeather(payload) {
    if (getBackendMode() === 'live') {
      return liveFetch('/api/weather/verify', { method: 'POST', body: JSON.stringify(payload) });
    }
    const user = getDemoUser();
    const state = loadDemoState();
    const base = demoBaseline(payload.region, payload.season);
    let actualMm;
    let severity;
    if (payload.scenario === 'custom') {
      actualMm = Math.round(Number(payload.custom_rainfall_mm) * 10) / 10;
      severity = demoClassifySeverity(actualMm, base.historical_avg_mm, base.default_threshold_mm);
    } else {
      const mult =
        payload.scenario === 'severe_drought'
          ? 0.44
          : payload.scenario === 'moderate_drought'
            ? 0.61
            : payload.scenario === 'excess'
              ? 1.24
              : 0.96;
      actualMm = Math.round(base.historical_avg_mm * mult * 10) / 10;
      severity = demoClassifySeverity(actualMm, base.historical_avg_mm, base.default_threshold_mm);
    }
    const deficitPct = Math.round(Math.max(0, ((base.historical_avg_mm - actualMm) / base.historical_avg_mm) * 100) * 10) / 10;
    const reading = {
      id: Date.now(),
      region: payload.region,
      season: payload.season,
      station_id: base.station_id,
      historical_avg_mm: base.historical_avg_mm,
      threshold_mm: base.default_threshold_mm,
      actual_mm: actualMm,
      deficit_pct: deficitPct,
      severity,
      scenario: payload.scenario,
      source: 'Simulated IMD-Style Weather Oracle',
      recorded_by: user.email,
      recorded_at: nowIso(),
    };
    state.weather_readings.unshift(reading);

    const evaluations = [];
    for (const loan of state.loans) {
      if (loan.region !== payload.region || loan.season !== payload.season) continue;
      if (loan.policy) {
        if (loan.policy.payout_executed) {
          evaluations.push({
            policy_code: loan.policy.policy_code,
            loan_code: loan.loan_code,
            eligible: false,
            paid: false,
            blocked_duplicate: true,
            reason: 'Duplicate payout blocked — policy already paid out this season.',
            calculated_amount: 0,
          });
          continue;
        }
        const calc = demoCalcPayout(actualMm, loan.policy.rainfall_threshold_mm, loan.policy.coverage_amount, loan.outstanding_balance);
        if (payload.auto_execute_payouts && calc.eligible && loan.status === 'Approved') {
          evaluations.push(await demoExecutePayout(state, loan, actualMm, user.email));
        } else {
          loan.policy.observed_rainfall_mm = actualMm;
          loan.policy.eligibility_status = calc.eligible ? 'Eligible — Ready for Payout' : 'Not Eligible';
          loan.policy.eligibility_reason = calc.reason;
          loan.policy.verified_at = nowIso();
          evaluations.push({ policy_code: loan.policy.policy_code, loan_code: loan.loan_code, paid: false, ...calc });
        }
      } else if (actualMm < base.default_threshold_mm && loan.status === 'Approved' && loan.outstanding_balance > 0) {
        loan.needs_bank_review = true;
        if (loan.review_status === 'None') loan.review_status = 'Pending Review';
        if (!loan.review_note) {
          loan.review_note = `Uninsured loan in ${severity} zone (${actualMm} mm vs ${base.default_threshold_mm} mm threshold). Bank review needed.`;
        }
      }
    }
    saveDemoState(state);
    return { reading, policy_evaluations: evaluations };
  },

  async triggerPayout(policyCode, observedRainfallMm) {
    if (getBackendMode() === 'live') {
      return liveFetch(`/api/policies/${policyCode}/payout`, {
        method: 'POST',
        body: JSON.stringify({ observed_rainfall_mm: Number(observedRainfallMm) }),
      });
    }
    const user = getDemoUser();
    const state = loadDemoState();
    const loan = state.loans.find((l) => l.policy?.policy_code === policyCode);
    if (!loan) throw new Error('Policy not found.');
    const res = await demoExecutePayout(state, loan, Number(observedRainfallMm), user.email);
    saveDemoState(state);
    return res;
  },

  async topUpFund(amount) {
    if (getBackendMode() === 'live') {
      return liveFetch('/api/fund/topup', { method: 'POST', body: JSON.stringify({ amount: Number(amount) }) });
    }
    const user = getDemoUser();
    const state = loadDemoState();
    state.insurance_fund.current_balance += Number(amount);
    state.insurance_fund.updated_at = nowIso();
    await appendDemoEvent(state, 'FUND', 'POOL_TOPPED_UP', Number(amount), 'Demo insurance corpus top-up', user.email);
    saveDemoState(state);
    return state.insurance_fund;
  },

  async getPayouts() {
    if (getBackendMode() === 'live') return liveFetch('/api/payouts');
    return loadDemoState().payouts;
  },

  async getLedger() {
    if (getBackendMode() === 'live') return liveFetch('/api/ledger');
    const state = loadDemoState();
    return {
      blockchain: { mode: 'local_hash_chain', connected_onchain: false },
      events: state.ledger_events,
    };
  },
};
