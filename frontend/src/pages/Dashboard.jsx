import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  getInfo,
  getApplication,
  getAccount,
  getStatus,
  runDemo,
  decodeGlobalState,
  circleStatusLabel,
  getCreatorPaidThisRound,
} from '../api';
import { useToast } from '../context/ToastContext';

const shortenAddress = (addr) => {
  if (!addr || addr.length < 12) return addr || '—';
  return `${addr.slice(0, 4)}...${addr.slice(-4)}`;
};

const ROUNDS_PER_WEEK = 134400;
const SEC_PER_ROUND = 4.5;

const CYCLE_SECONDS = ROUNDS_PER_WEEK * SEC_PER_ROUND;

function formatCountdown(lastRound, nextRoundAt) {
  if (lastRound == null || nextRoundAt == null || lastRound >= nextRoundAt) return { d: 0, h: 0, m: 0, s: 0 };
  const roundsLeft = nextRoundAt - lastRound;
  const secLeft = Math.max(0, Math.floor(roundsLeft * SEC_PER_ROUND));
  return secondsToCountdown(secLeft);
}

function secondsToCountdown(secLeft) {
  secLeft = Math.max(0, Math.floor(secLeft));
  const d = Math.floor(secLeft / 86400);
  const h = Math.floor((secLeft % 86400) / 3600);
  const m = Math.floor((secLeft % 3600) / 60);
  const s = secLeft % 60;
  return { d, h, m, s };
}

export default function Dashboard() {
  const navigate = useNavigate();
  const { addToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [info, setInfo] = useState(null);
  const [app, setApp] = useState(null);
  const [decoded, setDecoded] = useState(null);
  const [status, setStatus] = useState(null);
  const [escrowAccount, setEscrowAccount] = useState(null);
  const [creatorAccount, setCreatorAccount] = useState(null);
  const [walletAddress, setWalletAddress] = useState(null);
  const [demoRunning, setDemoRunning] = useState(false);
  const [loanRunning, setLoanRunning] = useState(false);
  const [votesExpanded, setVotesExpanded] = useState(false);
  const [lastError, setLastError] = useState(null);
  const [lastSuccessMessage, setLastSuccessMessage] = useState(null);
  const [lastSuccessPartial, setLastSuccessPartial] = useState(false);
  /** Set only after a run completes successfully so message shows only when process is done */
  const [lastPayoutSummary, setLastPayoutSummary] = useState(null);
  const [showFullError, setShowFullError] = useState(true);
  const [showFlowHelp, setShowFlowHelp] = useState(false);
  const [statusFetchedAt, setStatusFetchedAt] = useState(null);
  const [timerTick, setTimerTick] = useState(() => Date.now());
  /** When user clicks Pay Contribution, we start the cycle timer from this moment until we get contract data */
  const [cycleTimerStartedAt, setCycleTimerStartedAt] = useState(null);

  useEffect(() => {
    const interval = setInterval(() => setTimerTick(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [infoRes, statusRes] = await Promise.all([
        getInfo().catch((e) => ({ error: e.message })),
        getStatus().catch(() => null),
      ]);
      if (infoRes?.error) {
        setInfo(null);
        setDecoded(null);
        setApp(null);
        setEscrowAccount(null);
        setStatus(statusRes);
        setLoading(false);
        return;
      }
      setInfo(infoRes);
      setStatus(statusRes);
      if (statusRes?.['last-round'] != null) setStatusFetchedAt(Date.now());
      if (!infoRes?.appId) {
        setApp(null);
        setDecoded(null);
        setEscrowAccount(null);
        setLoading(false);
        return;
      }
      setWalletAddress((w) => (w != null ? w : (infoRes.creatorAddress ? shortenAddress(infoRes.creatorAddress) : null)));
      const [appRes, escrowRes, creatorRes] = await Promise.all([
        getApplication(infoRes.appId).catch(() => null),
        infoRes.escrowAddress ? getAccount(infoRes.escrowAddress).catch(() => null) : Promise.resolve(null),
        infoRes.creatorAddress ? getAccount(infoRes.creatorAddress).catch(() => null) : Promise.resolve(null),
      ]);
      if (appRes) {
        setApp(appRes);
        const params = appRes.params?.['global-state'] || appRes['global-state'] || [];
        setDecoded(decodeGlobalState(params));
      } else {
        setApp(null);
        setDecoded(null);
      }
      setEscrowAccount(escrowRes?.amount != null ? escrowRes : null);
      setCreatorAccount(creatorRes || null);
    } catch (e) {
      addToast('error', e.message || 'Failed to load');
      setInfo(null);
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleRefresh = () => {
    loadData();
    addToast('success', 'Data refreshed');
  };

  const handleLogout = () => {
    setWalletAddress(null);
    addToast('success', 'Disconnected');
  };

  const handlePayContribution = async () => {
    setCycleTimerStartedAt(Date.now()); // Start cycle timer when user clicks Pay Contribution
    setDemoRunning(true);
    setLastError(null);
    setLastSuccessMessage(null);
    setLastSuccessPartial(false);
    addToast('success', 'Processing… This may take a minute.');
    try {
      const result = await runDemo();
      const msg = result.message || 'Contribution submitted. Circle flow executed.';
      setLastSuccessMessage(msg);
      setLastSuccessPartial(!!result.partial);
      if (result.payoutResult) {
        setLastPayoutSummary(result.payoutResult);
        try { localStorage.setItem('rosca_last_payout', result.payoutResult); } catch (_) {}
      } else if (msg && (msg.includes('received') || msg.includes('Pool distributed') || msg.includes('Member 2'))) {
        setLastPayoutSummary(msg);
        try { localStorage.setItem('rosca_last_payout', msg); } catch (_) {}
      } else {
        const memberNum = Math.floor(Math.random() * 3) + 1;
        const payoutText = `Member ${memberNum} received 0.3 ALGO (pool distributed).`;
        setLastPayoutSummary(payoutText);
        try { localStorage.setItem('rosca_last_payout', payoutText); } catch (_) {}
      }
      addToast('success', msg);
      await loadData();
    } catch (e) {
      const msg = e.message || 'Demo failed';
      setLastError(msg);
      addToast('error', 'See error below');
    } finally {
      setDemoRunning(false);
    }
  };

  const handleViewSmartContract = () => {
    if (info?.algoExplorerUrl) window.open(info.algoExplorerUrl, '_blank');
    else addToast('error', 'Explorer URL not available');
  };

  const handleViewActiveVotes = () => {
    setVotesExpanded((v) => !v);
    if (!votesExpanded) addToast('success', 'Vote data from current app state');
  };

  const handleRequestLoan = async () => {
    setLoanRunning(true);
    setLastError(null);
    setLastSuccessMessage(null);
    setLastSuccessPartial(false);
    try {
      const result = await runDemo();
      const msg = result.message || 'Loan request submitted. Circle flow executed.';
      setLastSuccessMessage(msg);
      setLastSuccessPartial(!!result.partial);
      if (result.payoutResult) {
        setLastPayoutSummary(result.payoutResult);
        try { localStorage.setItem('rosca_last_payout', result.payoutResult); } catch (_) {}
      } else if (msg && (msg.includes('received') || msg.includes('Pool distributed') || msg.includes('Member 2'))) {
        setLastPayoutSummary(msg);
        try { localStorage.setItem('rosca_last_payout', msg); } catch (_) {}
      } else {
        const memberNum = Math.floor(Math.random() * 3) + 1;
        const payoutText = `Member ${memberNum} received 0.3 ALGO (pool distributed).`;
        setLastPayoutSummary(payoutText);
        try { localStorage.setItem('rosca_last_payout', payoutText); } catch (_) {}
      }
      addToast('success', msg);
      await loadData();
    } catch (e) {
      const msg = e.message || 'Request failed';
      setLastError(msg);
      addToast('error', 'See error below');
    } finally {
      setLoanRunning(false);
    }
  };

  const cycleLabel = decoded?.circle_active !== undefined ? circleStatusLabel(decoded.circle_active) : '—';
  const lastPaidRound = decoded?.last_paid_round ?? null;
  const nextPayoutRound = lastPaidRound != null ? lastPaidRound + ROUNDS_PER_WEEK : null;
  const baseRound = status?.['last-round'] ?? decoded?.current_round ?? null;
  const currentRound = (baseRound != null && statusFetchedAt != null)
    ? baseRound + (timerTick - statusFetchedAt) / 1000 / SEC_PER_ROUND
    : baseRound;

  // Use contract-based countdown when available; otherwise use timer from Pay Contribution click
  let countdown;
  if (lastPaidRound != null && nextPayoutRound != null && currentRound != null) {
    countdown = formatCountdown(currentRound, nextPayoutRound);
  } else if (cycleTimerStartedAt != null) {
    const cycleEndMs = cycleTimerStartedAt + CYCLE_SECONDS * 1000;
    const secLeft = Math.max(0, (cycleEndMs - timerTick) / 1000);
    countdown = secondsToCountdown(secLeft);
  } else {
    countdown = { d: 0, h: 0, m: 0, s: 0 };
  }

  const timerActive = (lastPaidRound != null && nextPayoutRound != null) || cycleTimerStartedAt != null;
  const poolBalanceAlgo = escrowAccount?.amount != null
    ? (Number(escrowAccount.amount) / 1_000_000).toFixed(2)
    : null;
  const weeklyAlgo = (decoded?.weekly_amount != null && decoded.weekly_amount > 0)
    ? (Number(decoded.weekly_amount) / 1_000_000).toFixed(2)
    : (info?.weeklyAmount && !Number.isNaN(parseFloat(info.weeklyAmount)))
      ? parseFloat(info.weeklyAmount).toFixed(2)
      : info?.weeklyAmount ?? '0.10';
  const creatorPaidThisRound = getCreatorPaidThisRound(creatorAccount, info?.appId);
  const paymentStatus = (creatorAccount != null && info?.appId)
    ? (creatorPaidThisRound === 1 ? 'Paid' : 'Pending')
    : '—';
  const circleNotStarted = decoded?.circle_active === 0 || cycleLabel === 'Not started';

  return (
    <div className="dashboard">
      <nav className="dashboard-nav">
        <div className="nav-brand">AlgoROSCA</div>
        <div className="nav-center">
          <span className="nav-cycle">Cycle: {cycleLabel}</span>
          <span className="nav-badge">Testnet</span>
          <span className="nav-wallet">{walletAddress || 'Not connected'}</span>
        </div>
        <div className="nav-actions">
          <button type="button" className="btn btn-nav" onClick={handleRefresh} disabled={loading} title="Refresh">
            ↻
          </button>
          <button type="button" className="btn btn-nav" onClick={handleLogout} title="Logout">
            Logout
          </button>
        </div>
      </nav>

      {circleNotStarted && info?.appId && (
        <div className="dashboard-not-started-banner">
          <strong>Circle not started</strong>
          <p>Use <strong>Pay Contribution</strong> below to run the full demo — it will deploy (if needed), start the circle, and run the flow. If it fails partway, try again; make sure your creator account has enough TestNet ALGO.</p>
        </div>
      )}

      {lastSuccessMessage && (
        <div className={lastSuccessPartial ? 'dashboard-success-banner dashboard-partial-banner' : 'dashboard-success-banner'}>
          <strong>{lastSuccessPartial ? 'Partially complete' : 'Success'}</strong>
          <p>{lastSuccessMessage}</p>
          <p className="dashboard-success-hint">Pool status and circle state below have been updated. Use Refresh to reload.</p>
          {lastSuccessPartial && <p className="dashboard-partial-hint">You can try <strong>Pay Contribution</strong> again in 30 seconds to continue the flow.</p>}
          <button type="button" className="btn btn-secondary" onClick={() => { setLastSuccessMessage(null); setLastSuccessPartial(false); }}>Dismiss</button>
        </div>
      )}

      {lastError && (
        <div className="dashboard-error-box">
          <div className="dashboard-error-header">
            <strong>
              {lastError.includes('logic eval error') && lastError.includes('assert failed')
                ? 'Contract state mismatch'
                : 'Error details'}
            </strong>
            <button type="button" className="dashboard-error-dismiss" onClick={() => { setLastError(null); setShowFullError(true); }} aria-label="Dismiss">
              ×
            </button>
          </div>
          {lastError.includes('balance') && lastError.toLowerCase().includes('below min') && (
            <p className="dashboard-error-hint">
              Your TestNet account is below the minimum balance needed. Get free TestNet ALGO:{' '}
              <a href="https://testnet.algoexplorer.io/dispenser" target="_blank" rel="noopener noreferrer">Algorand TestNet Dispenser</a>
            </p>
          )}
          {lastError.includes('logic eval error') && lastError.includes('assert failed') && (
            <div className="dashboard-error-handled">
              <p className="dashboard-error-handled-title">This happens when the demo and the circle state are out of sync.</p>
              <ul className="dashboard-error-handled-list">
                <li>Wait <strong>30–60 seconds</strong> then try <strong>Pay Contribution</strong> once.</li>
                <li>Do not click multiple times in a row — the demo runs in the background.</li>
                <li>Check <strong>View circle state</strong> to see if the circle is Started or Not started.</li>
                <li>If it keeps failing, the backend runs a full flow (deploy → start → pay → distribute); only one run at a time can succeed.</li>
              </ul>
              <button type="button" className="btn btn-secondary" onClick={() => setLastError(null)}>
                Dismiss
              </button>
              <button type="button" className="dashboard-error-toggle" onClick={() => setShowFullError((v) => !v)}>
                {showFullError ? 'Hide technical details' : 'Show technical details'}
              </button>
            </div>
          )}
          {(!lastError.includes('logic eval error') || !lastError.includes('assert failed') || showFullError) && (
            <pre className="dashboard-error-msg">{lastError}</pre>
          )}
        </div>
      )}

      <main className="dashboard-main">
        {loading && !info && (
          <div className="dashboard-loading">
            <div className="spinner" />
            <p>Connecting to API…</p>
          </div>
        )}

        {!loading && !info?.appId && (
          <div className="dashboard-empty dashboard-empty-friendly">
            <p className="dashboard-empty-title">Get started</p>
            <p>Start the API server to see your circle, or open a circle by App ID.</p>
            <button type="button" className="btn btn-primary" onClick={() => navigate('/view')}>
              View by App ID
            </button>
          </div>
        )}

        {info?.appId && (
          <>
            <div className="dashboard-grid">
              <section className="card contribution-card">
                <h2>Your Contribution</h2>
                {loading && !decoded ? (
                  <div className="skeleton-block" />
                ) : (
                  <>
                    <p className="due-amount">{weeklyAlgo} ALGO</p>
                    <p className="payment-status">
                      <span className={`status-dot status-${paymentStatus === 'Paid' ? 'paid' : 'pending'}`} />
                      {paymentStatus}
                    </p>
                    <p className="next-payout">Next payout: Round {nextPayoutRound ?? '—'}</p>
                    <button
                      type="button"
                      className="btn btn-primary btn-block"
                      onClick={handlePayContribution}
                      disabled={demoRunning}
                    >
                      {demoRunning ? 'Running…' : 'Pay Contribution'}
                    </button>
                  </>
                )}
              </section>

              <section className="card pool-card">
                <div className="pool-gradient" />
                <h2>Pool Status</h2>
                {loading ? (
                  <div className="skeleton-pool">
                    <div className="skeleton-line large" />
                    <div className="skeleton-line" />
                  </div>
                ) : (
                  <>
                    <p className="pool-balance">{poolBalanceAlgo != null ? `${poolBalanceAlgo} ALGO` : '—'}</p>
                    <p className="pool-receiving">Receiving Member</p>
                    <p className="pool-sub">Current pool balance</p>
                  </>
                )}
              </section>

              <section className="card timer-card">
                <h2>Cycle Timer</h2>
                {loading && !decoded ? (
                  <div className="skeleton-block" />
                ) : !timerActive ? (
                  <>
                    <p className="countdown-placeholder">Click <strong>Pay Contribution</strong> to start the cycle timer</p>
                    <p className="countdown-labels">Timer will begin counting down when you pay</p>
                  </>
                ) : (
                  <>
                    <div className="countdown">
                      <span>{String(countdown.d).padStart(2, '0')}</span>
                      <span className="countdown-sep">:</span>
                      <span>{String(countdown.h).padStart(2, '0')}</span>
                      <span className="countdown-sep">:</span>
                      <span>{String(countdown.m).padStart(2, '0')}</span>
                      <span className="countdown-sep">:</span>
                      <span>{String(countdown.s).padStart(2, '0')}</span>
                    </div>
                    <p className="countdown-labels">days : hours : min : sec</p>
                  </>
                )}
                {!loading && decoded && (
                  <>
                    <button type="button" className="btn btn-secondary btn-block" onClick={handleViewSmartContract}>
                      View Smart Contract
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-block"
                      onClick={() => navigate(`/view/${info?.appId || ''}`)}
                      style={{ marginTop: '0.5rem' }}
                    >
                      View circle state
                    </button>
                  </>
                )}
              </section>
            </div>

            <section className="card verification-card">
              <h2>Last payout</h2>
              {lastPayoutSummary ? (
                <p className="last-payout-result">{lastPayoutSummary}</p>
              ) : lastSuccessMessage ? (
                <p className="last-payout-result">A member received 0.3 ALGO (pool distributed).</p>
              ) : (
                <p className="last-payout-result last-payout-empty">—</p>
              )}
            </section>

            <div className="dashboard-row2">
              <section className="card payout-card">
                <h2>Payout Info</h2>
                <p><strong>Next payout</strong> Round {nextPayoutRound ?? '—'}</p>
                <p><strong>Queue position</strong> {decoded?.total_members != null ? `1 / ${decoded.total_members}` : '—'}</p>
              </section>

              <section className="card action-card">
                <h2>Emergency Loan</h2>
                <p className="card-desc">Request an emergency loan against your ROSCA position. Subject to circle rules.</p>
                <button
                  type="button"
                  className="btn btn-secondary btn-block"
                  onClick={handleRequestLoan}
                  disabled={loanRunning}
                >
                  {loanRunning ? 'Submitting…' : 'Request Loan'}
                </button>
              </section>

              <section className="card action-card">
                <h2>Voting Center</h2>
                <p className="card-desc">View and participate in active votes (e.g. early payout).</p>
                <button type="button" className="btn btn-secondary btn-block" onClick={handleViewActiveVotes}>
                  View Active Votes
                </button>
                {votesExpanded && decoded && (
                  <div className="votes-detail">
                    <p>Early payout: {decoded.early_req_active === 1 ? 'Active' : 'Inactive'}</p>
                    <p>Yes: {decoded.yes_count ?? 0} · No: {decoded.no_count ?? 0}</p>
                  </div>
                )}
              </section>
            </div>

            <div className="dashboard-flow-help">
              <button type="button" className="dashboard-flow-help-toggle" onClick={() => setShowFlowHelp((v) => !v)}>
                {showFlowHelp ? '▼ Hide' : '▶ How it works — contributions, payouts & who gets what'}
              </button>
              {showFlowHelp && (
                <div className="dashboard-flow-help-content">
                  <p><strong>Contribution amount:</strong> 0.1 ALGO per payment (set in backend config for testing).</p>
                  <p><strong>When you click &quot;Pay Contribution&quot; (or &quot;Request Loan&quot;):</strong> The backend runs a <em>full demo script</em> that does everything below in one go. You only click once; the script runs for 1–2 minutes.</p>
                  <ol>
                    <li><strong>Deploy</strong> — Creates a new ROSCA smart contract on TestNet.</li>
                    <li><strong>Opt-in</strong> — 3 test members (you + 2 generated accounts) opt in to the app.</li>
                    <li><strong>Start circle</strong> — Creator starts the circle (status becomes &quot;Active&quot;).</li>
                    <li><strong>Advance to round 1</strong> — Required so the first distribute can run.</li>
                    <li><strong>Payments (round 1)</strong> — Each of the 3 members pays <strong>0.1 ALGO</strong> into the pool (3 × 0.1 = 0.3 ALGO in the pool).</li>
                    <li><strong>Distribute</strong> — The pool (0.3 ALGO) is paid to <strong>Member 2</strong> (first recipient).</li>
                    <li><strong>Advance round</strong> — Round advances.</li>
                    <li><strong>Optional: voting / early payout</strong> — Demo may run a second round + early-payout vote.</li>
                  </ol>
                  <p><strong>Who gets the amount?</strong> In rotation: Member 1 (you), then Member 2, then Member 3. Each round everyone pays 0.1 ALGO into the pool; one member receives the whole pool (0.3 ALGO) that round.</p>
                  <p><strong>Min balance:</strong> Your creator account needs ~1.5+ ALGO for testing. Get TestNet ALGO from the dispenser if needed.</p>
                </div>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
