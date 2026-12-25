import React, { useCallback, useEffect, useState } from 'react';
import {
  Sprout,
  LayoutDashboard,
  PlusCircle,
  AlertTriangle,
  Link2,
  CloudRain,
  LogOut,
  Menu,
  RotateCcw,
  CheckCircle2,
  AlertCircle,
  Users,
} from 'lucide-react';
import { api, detectBackendMode, getBackendMode, getToken, resetDemoState, setToken } from './api/client';
import AuthView from './components/AuthView';
import FarmerDashboard from './components/FarmerDashboard';
import BankDashboard from './components/BankDashboard';
import InsuranceDashboard from './components/InsuranceDashboard';
import LedgerTable from './components/LedgerTable';
import LoanDetailModal from './components/LoanDetailModal';
import { initials } from './utils/format';

const DEMO_CREDS = {
  farmer: ['farmer@agritrust.demo', 'farmer123'],
  bank: ['bank@agritrust.demo', 'bank123'],
  insurance: ['insurance@agritrust.demo', 'insure123'],
};

export default function App() {
  const [booting, setBooting] = useState(true);
  const [mode, setMode] = useState('demo');
  const [user, setUser] = useState(null);
  const [meta, setMeta] = useState(null);
  const [loans, setLoans] = useState([]);
  const [policies, setPolicies] = useState([]);
  const [payouts, setPayouts] = useState([]);
  const [weatherReadings, setWeatherReadings] = useState([]);
  const [summary, setSummary] = useState(null);
  const [ledger, setLedger] = useState({ blockchain: {}, events: [] });
  const [activeTab, setActiveTab] = useState('overview');
  const [selectedLoan, setSelectedLoan] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [toast, setToast] = useState(null);

  const showToast = useCallback((message, kind = 'success') => {
    setToast({ message, kind, id: Date.now() });
    setTimeout(() => {
      setToast((prev) => (prev && prev.message === message ? null : prev));
    }, 3800);
  }, []);

  const refreshData = useCallback(async () => {
    const [m, lns, pols, pays, wth, sum, led] = await Promise.all([
      api.getMeta(),
      api.getLoans(),
      api.getPolicies(),
      api.getPayouts(),
      api.getWeatherReadings(),
      api.getSummary(),
      api.getLedger(),
    ]);
    setMeta(m);
    setLoans(lns);
    setPolicies(pols);
    setPayouts(pays);
    setWeatherReadings(wth);
    setSummary(sum);
    setLedger(led);
    setSelectedLoan((prev) =>
      prev ? lns.find((x) => x.loan_code === prev.loan_code) || null : null
    );
  }, []);

  useEffect(() => {
    (async () => {
      const detected = await detectBackendMode();
      setMode(detected);
      try {
        const m = await api.getMeta();
        setMeta(m);
        if (getToken()) {
          const u = await api.me();
          setUser(u);
          await refreshData();
        }
      } catch {
        setToken(null);
        setUser(null);
      } finally {
        setBooting(false);
      }
    })();
  }, [refreshData]);

  const handleLogin = async (email, password) => {
    const u = await api.login(email, password);
    setUser(u);
    setActiveTab('overview');
    await refreshData();
    showToast(`Signed in as ${u.name} (${u.role})`);
  };

  const handleRegister = async (payload) => {
    const u = await api.register(payload);
    setUser(u);
    setActiveTab('overview');
    await refreshData();
    showToast(`Welcome to AgriTrust, ${u.name}!`);
  };

  const handleLogout = () => {
    setToken(null);
    setUser(null);
    setSelectedLoan(null);
    setSidebarOpen(false);
  };

  const handleRoleSwitch = async (nextRole) => {
    const creds = DEMO_CREDS[nextRole];
    if (!creds) return;
    try {
      await handleLogin(creds[0], creds[1]);
    } catch (err) {
      showToast(err.message || 'Could not switch role', 'error');
    }
  };

  const handleResetDemo = async () => {
    resetDemoState();
    await refreshData();
    showToast('Demo data reset to initial seeded state');
  };

  const handleCreateLoan = async (payload) => {
    const created = await api.createLoan(payload);
    await refreshData();
    return created;
  };

  const handleDecide = async (loanCode, payload) => {
    await api.decideLoan(loanCode, payload);
    await refreshData();
    showToast(`${loanCode} updated to ${payload.decision}`);
  };

  const handleReview = async (loanCode, payload) => {
    await api.reviewLoan(loanCode, payload);
    await refreshData();
    showToast(`Review logged for ${loanCode}: ${payload.action}`);
  };

  const handleRepay = async (loanCode, amount) => {
    const updated = await api.repayLoan(loanCode, amount, 'Borrower repayment via AgriTrust portal');
    await refreshData();
    showToast(
      updated.status === 'Closed'
        ? `${loanCode} fully repaid and closed!`
        : `Repayment recorded. Balance now ₹${updated.outstanding_balance.toLocaleString('en-IN')}`
    );
  };

  const handleEnrollInsurance = async (loanCode, plan) => {
    await api.enrollInsurance(loanCode, plan);
    await refreshData();
    showToast(`Weather insurance policy activated for ${loanCode}`);
  };

  const handleVerifyWeather = async (payload) => {
    const res = await api.verifyWeather(payload);
    await refreshData();
    return res;
  };

  const handleTriggerPayout = async (policyCode, observedMm) => {
    const res = await api.triggerPayout(policyCode, observedMm);
    await refreshData();
    return res;
  };

  const handleTopUpFund = async (amount) => {
    await api.topUpFund(amount);
    await refreshData();
    showToast('Added ₹5,00,000 to demo insurance corpus');
  };

  if (booting) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: 'var(--bg-canvas)' }}>
        <div style={{ textAlign: 'center' }}>
          <div className="brand-icon" style={{ margin: '0 auto 14px', width: 48, height: 48 }}>
            <Sprout size={26} />
          </div>
          <p style={{ fontFamily: 'var(--font-display)', fontSize: '1.35rem', color: 'var(--bg-obsidian)' }}>
            Loading AgriTrust…
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <AuthView
          mode={mode}
          regions={meta?.regions}
          onLogin={handleLogin}
          onRegister={handleRegister}
        />
        {toast && (
          <div className={`toast ${toast.kind === 'error' ? 'error' : ''}`}>
            {toast.kind === 'error' ? <AlertCircle size={17} /> : <CheckCircle2 size={17} />}
            {toast.message}
          </div>
        )}
      </>
    );
  }

  const pendingCount = loans.filter((l) => l.status === 'Pending').length;
  const reviewCount = loans.filter((l) => l.needs_bank_review && l.status === 'Approved' && l.outstanding_balance > 0).length;

  const navItems =
    user.role === 'farmer'
      ? [
          { id: 'overview', label: 'Farmer Dashboard', icon: LayoutDashboard },
          { id: 'apply', label: 'Apply for Loan', icon: PlusCircle },
          { id: 'ledger', label: 'Audit Ledger', icon: Link2, badge: ledger.events?.length || 0 },
        ]
      : user.role === 'bank'
        ? [
            { id: 'overview', label: 'Bank Dashboard', icon: LayoutDashboard, badge: pendingCount || null },
            { id: 'reviews', label: 'Shortfall Reviews', icon: AlertTriangle, badge: reviewCount || null },
            { id: 'ledger', label: 'Audit Ledger', icon: Link2, badge: ledger.events?.length || 0 },
          ]
        : [
            { id: 'overview', label: 'Insurance & Weather', icon: CloudRain, badge: policies.length || null },
            { id: 'ledger', label: 'Audit Ledger', icon: Link2, badge: ledger.events?.length || 0 },
          ];

  const roleLabel =
    user.role === 'farmer'
      ? 'Farmer Portal'
      : user.role === 'bank'
        ? 'Bank Officer Desk'
        : 'Insurance Admin';

  const pageTitle =
    activeTab === 'ledger'
      ? 'Blockchain Audit Ledger'
      : activeTab === 'apply'
        ? 'Crop Loan Application'
        : activeTab === 'reviews'
          ? 'Unpaid Balance Reviews'
          : roleLabel;

  const currentMode = getBackendMode();

  return (
    <div className="app-shell">
      <div className={`sidebar-backdrop ${sidebarOpen ? 'open' : ''}`} onClick={() => setSidebarOpen(false)} />

      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <div className="brand-mark">
            <div className="brand-icon">
              <Sprout size={20} />
            </div>
            <span className="brand-wordmark">AgriTrust</span>
          </div>
          <span className="sidebar-role-tag">{roleLabel}</span>
        </div>

        <div className="nav-section-label">Workspace</div>
        <nav className="nav-list">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={`nav-btn ${activeTab === item.id ? 'active' : ''}`}
                onClick={() => {
                  setActiveTab(item.id);
                  setSidebarOpen(false);
                }}
              >
                <Icon size={18} />
                <span>{item.label}</span>
                {item.badge != null && <span className="nav-badge">{item.badge}</span>}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-user">
            <div className="user-avatar">{initials(user.name)}</div>
            <div className="user-meta">
              <strong>{user.name}</strong>
              <span>{user.email}</span>
            </div>
          </div>
          <div className="sidebar-actions">
            {currentMode === 'demo' && (
              <button className="sidebar-ghost-btn" onClick={handleResetDemo} title="Reset synthetic demo data">
                <RotateCcw size={13} /> Reset
              </button>
            )}
            <button className="sidebar-ghost-btn" onClick={handleLogout}>
              <LogOut size={13} /> Sign Out
            </button>
          </div>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button className="mobile-menu-btn" onClick={() => setSidebarOpen(true)} aria-label="Open menu">
              <Menu size={20} />
            </button>
            <h1 className="page-title">{pageTitle}</h1>
          </div>

          <div className="topbar-right">
            <div className="role-switcher" title="Switch demo role instantly">
              <Users size={14} />
              <select value={user.role} onChange={(e) => handleRoleSwitch(e.target.value)}>
                <option value="farmer">Farmer View</option>
                <option value="bank">Bank View</option>
                <option value="insurance">Insurance View</option>
              </select>
            </div>
            <span className={`mode-pill ${currentMode === 'live' ? 'live' : 'demo'}`}>
              {currentMode === 'live'
                ? ledger?.blockchain?.connected_onchain
                  ? 'Live API + Hardhat'
                  : 'Live FastAPI + SQLite'
                : 'GitHub Demo Mode'}
            </span>
          </div>
        </header>

        <main className="content-body">
          {activeTab === 'ledger' ? (
            <LedgerTable ledger={ledger} onToast={showToast} />
          ) : user.role === 'farmer' ? (
            <FarmerDashboard
              activeTab={activeTab}
              setActiveTab={setActiveTab}
              user={user}
              loans={loans}
              weatherReadings={weatherReadings}
              meta={meta}
              onPreviewRisk={api.previewRisk}
              onCreateLoan={handleCreateLoan}
              onSelectLoan={setSelectedLoan}
              onToast={showToast}
            />
          ) : user.role === 'bank' ? (
            <BankDashboard
              activeTab={activeTab}
              loans={loans}
              summary={summary}
              meta={meta}
              onSelectLoan={setSelectedLoan}
            />
          ) : (
            <InsuranceDashboard
              loans={loans}
              policies={policies}
              payouts={payouts}
              weatherReadings={weatherReadings}
              summary={summary}
              meta={meta}
              onVerifyWeather={handleVerifyWeather}
              onTriggerPayout={handleTriggerPayout}
              onTopUpFund={handleTopUpFund}
              onSelectLoan={setSelectedLoan}
              onToast={showToast}
            />
          )}
        </main>
      </div>

      {selectedLoan && (
        <LoanDetailModal
          loan={selectedLoan}
          userRole={user.role}
          insurancePlans={meta?.insurance_plans}
          onClose={() => setSelectedLoan(null)}
          onDecide={handleDecide}
          onReview={handleReview}
          onRepay={handleRepay}
          onEnrollInsurance={handleEnrollInsurance}
          onTriggerPayout={handleTriggerPayout}
          onToast={showToast}
        />
      )}

      {toast && (
        <div className={`toast ${toast.kind === 'error' ? 'error' : ''}`}>
          {toast.kind === 'error' ? <AlertCircle size={17} /> : <CheckCircle2 size={17} />}
          {toast.message}
        </div>
      )}
    </div>
  );
}
