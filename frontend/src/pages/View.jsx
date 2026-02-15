import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  getApplication,
  getInfo,
  decodeGlobalState,
  circleStatusLabel,
} from '../api';

export default function View() {
  const { appId: paramAppId } = useParams();
  const navigate = useNavigate();
  const [appId, setAppId] = useState(paramAppId || '');
  const [loading, setLoading] = useState(!!paramAppId);
  const [error, setError] = useState(null);
  const [app, setApp] = useState(null);
  const [decoded, setDecoded] = useState(null);

  useEffect(() => {
    if (!paramAppId) {
      getInfo()
        .then((info) => {
          if (info.appId) {
            setAppId(info.appId);
            setLoading(true);
          }
        })
        .catch(() => {});
      return;
    }
    setAppId(paramAppId);
    setLoading(true);
    setError(null);
  }, [paramAppId]);

  useEffect(() => {
    if (!appId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    getApplication(appId)
      .then((data) => {
        if (cancelled) return;
        setApp(data);
        const params = data.params?.['global-state'] || data['global-state'] || [];
        setDecoded(decodeGlobalState(params));
        setError(null);
      })
      .catch((e) => {
        if (!cancelled) setError(e.message || 'Failed to load application');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [appId]);

  const handleSubmit = (e) => {
    e.preventDefault();
    const id = (e.target.appId?.value || '').trim();
    if (id) navigate(`/view/${id}`);
  };

  const circleActive = decoded?.circle_active;
  const statusLabel = circleActive !== undefined ? circleStatusLabel(circleActive) : '—';
  const weeklyAlgo = decoded?.weekly_amount != null
    ? (Number(decoded.weekly_amount) / 1_000_000).toFixed(2)
    : '—';

  return (
    <div className="page view">
      <header className="header">
        <button type="button" className="back" onClick={() => navigate('/')}>← Home</button>
        <h1>Circle state</h1>
      </header>

      {!paramAppId && (
        <form className="card form-card" onSubmit={handleSubmit}>
          <label htmlFor="appId">Application ID</label>
          <input
            id="appId"
            name="appId"
            type="text"
            value={appId}
            onChange={(e) => setAppId(e.target.value)}
            placeholder="e.g. 755520580"
          />
          <button type="submit" className="btn btn-primary">Load</button>
        </form>
      )}

      {loading && (
        <div className="state state-loading">
          <div className="spinner" />
          <p>Loading application…</p>
        </div>
      )}

      {error && !loading && (
        <div className="state state-error">
          <p className="error-message">{error}</p>
        </div>
      )}

      {!loading && !error && decoded && (
        <div className="state state-success">
          <section className="card results-card">
            <h2>Global state</h2>
            <dl className="results-list">
              <dt>Status</dt>
              <dd><span className="badge">{statusLabel}</span></dd>
              {statusLabel === 'Not started' && (
                <dd className="view-not-started-hint">
                  Go to the dashboard and use <strong>Pay Contribution</strong> to run the full demo and start the circle.
                </dd>
              )}

              <dt>Current round</dt>
              <dd>{decoded.current_round ?? '—'}</dd>

              <dt>Last paid round</dt>
              <dd>{decoded.last_paid_round ?? '—'}</dd>

              <dt>Weekly amount</dt>
              <dd>{weeklyAlgo} ALGO</dd>

              <dt>Total members</dt>
              <dd>{decoded.total_members ?? '—'}</dd>

              {decoded.early_req_active === 1 && (
                <>
                  <dt>Early payout vote</dt>
                  <dd>Yes: {decoded.yes_count ?? 0} · No: {decoded.no_count ?? 0}</dd>
                </>
              )}
            </dl>
          </section>
          <p className="meta">App ID: {appId}</p>
        </div>
      )}
    </div>
  );
}
