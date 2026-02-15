import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { getInfo, getStatus, runDemo } from '../api';

export default function Home() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [info, setInfo] = useState(null);
  const [status, setStatus] = useState(null);
  const [demoRunning, setDemoRunning] = useState(false);
  const [demoSuccess, setDemoSuccess] = useState(null);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [infoRes, statusRes] = await Promise.all([
        getInfo().catch((e) => ({ error: e.message })),
        getStatus().catch(() => null),
      ]);
      if (infoRes && infoRes.appId) setInfo(infoRes);
      else if (infoRes && infoRes.error) setError(infoRes.error);
      setStatus(statusRes);
    } catch (e) {
      setError(e.message || 'Could not reach API');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleView = () => {
    if (info && info.appId) navigate(`/view/${info.appId}`);
    else navigate('/view');
  };

  const handleRunDemo = async () => {
    setDemoRunning(true);
    setDemoSuccess(null);
    setError(null);
    try {
      await runDemo();
      setDemoSuccess(true);
      await loadData();
    } catch (e) {
      setError(e.message || 'Demo failed');
    } finally {
      setDemoRunning(false);
    }
  };

  return (
    <div className="page home">
      <header className="header">
        <h1>ROSCA</h1>
        <p className="tagline">Rotating Savings & Credit Circle</p>
      </header>

      {loading && (
        <div className="state state-loading">
          <div className="spinner" />
          <p>Connecting to API…</p>
        </div>
      )}

      {error && !loading && (
        <div className="state state-error">
          <p className="error-message">{error}</p>
          <p className="hint">Start the API server: from project root run <code>npm run dev</code></p>
        </div>
      )}

      {!loading && !error && (
        <div className="state state-success">
          <section className="card info-card">
            <h2>Deployed contract</h2>
            {info ? (
              <ul className="info-list">
                <li><strong>App ID</strong> {info.appId}</li>
                <li><strong>Weekly amount</strong> {info.weeklyAmount || '—'}</li>
                <li><strong>Escrow</strong> <code className="small">{info.escrowAddress?.slice(0, 12)}…</code></li>
                {info.algoExplorerUrl && (
                  <li>
                    <a href={info.algoExplorerUrl} target="_blank" rel="noopener noreferrer">View on AlgoExplorer</a>
                  </li>
                )}
              </ul>
            ) : (
              <p>No deployment info found. You can still view by App ID.</p>
            )}
          </section>
          {status && (
            <p className="network">Network: last round {status['last-round']}</p>
          )}
          {demoSuccess && (
            <p className="success-message">Demo completed. Circle started.</p>
          )}
          <div className="button-row">
            <button
              className="btn btn-primary"
              onClick={handleRunDemo}
              disabled={demoRunning}
            >
              {demoRunning ? 'Running demo…' : 'Run full demo'}
            </button>
            <button className="btn btn-secondary" onClick={handleView} disabled={demoRunning}>
              {info?.appId ? 'View circle state' : 'Enter App ID & view'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
