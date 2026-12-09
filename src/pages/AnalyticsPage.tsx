import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  Briefcase,
  FileSpreadsheet,
  Flame,
  ExternalLink,
  Loader2,
  Mail,
  Search,
  Target,
  TrendingUp,
} from "lucide-react";
import {
  fetchAnalytics,
  savePreferences,
  type ApplicationAnalytics,
} from "../lib/api";
import "./AnalyticsPage.css";
import LogoMark from "../components/LogoMark";

const STATUS_LABELS = ["prepared", "applied", "interview", "offer", "rejected"] as const;

export default function AnalyticsPage() {
  const [data, setData] = useState<ApplicationAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [targetDraft, setTargetDraft] = useState(5);
  const [savingGoal, setSavingGoal] = useState(false);
  const [goalNotice, setGoalNotice] = useState("");

  useEffect(() => {
    let alive = true;
    fetchAnalytics()
      .then((result) => {
        if (!alive) return;
        setData(result);
        setTargetDraft(result.goal.target);
      })
      .catch((err) => alive && setError((err as Error).message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  async function saveGoal() {
    setSavingGoal(true);
    setGoalNotice("");
    try {
      await savePreferences(targetDraft);
      const fresh = await fetchAnalytics();
      setData(fresh);
      setTargetDraft(fresh.goal.target);
      setGoalNotice("Daily goal saved.");
    } catch (err) {
      setGoalNotice((err as Error).message);
    } finally {
      setSavingGoal(false);
    }
  }

  const maxActivity = data
    ? Math.max(1, ...data.activity.flatMap((day) => [day.prepared, day.applied]))
    : 1;
  const appliedOrBeyond = data
    ? data.totals.applied + data.totals.interview + data.totals.offer + data.totals.rejected
    : 0;
  const funnel = data
    ? [
        { label: "Prepared", value: data.totals.applications },
        { label: "Applied", value: appliedOrBeyond },
        { label: "Interviews", value: data.totals.interviews },
        { label: "Offers", value: data.totals.offers },
      ]
    : [];
  const funnelMax = Math.max(1, ...funnel.map((item) => item.value));

  return (
    <div className="analytics-page" data-theme="ember">
      <header className="analytics-nav">
        <div className="analytics-shell analytics-nav-inner">
          <Link to="/studio" className="analytics-brand">
            <LogoMark className="analytics-mark" />
            Portfolio Jobs
          </Link>
          <nav>
            <Link to="/studio">
              <ArrowLeft size={13} /> Job search
            </Link>
          </nav>
        </div>
      </header>

      <main className="analytics-shell">
        <header className="analytics-head">
          <span className="analytics-eyebrow">
            <BarChart3 size={12} /> Performance
          </span>
          <h1>Application analytics</h1>
          <p>
            Your funnel from prepared kit to offer, where the interviews come from, and how
            much outreach is going out.
          </p>
        </header>

        {data && (
          <section className="analytics-goal">
            <div className="goal-main">
              <span className="goal-label">
                <Flame size={13} /> Daily application goal
              </span>
              <div className="goal-numbers">
                <strong>{data.goal.todayApplied}</strong>
                <span>/ {data.goal.target} today</span>
              </div>
              <div className="goal-track">
                <div
                  className="goal-fill"
                  style={{ width: `${data.goal.progress}%` }}
                />
              </div>
              <p>
                {data.goal.metToday
                  ? "Goal hit today."
                  : `${Math.max(0, data.goal.target - data.goal.todayApplied)} more to hit today's goal.`}{" "}
                <b>{data.goal.streak}-day streak</b> · best {data.goal.bestStreak}
              </p>
            </div>
            <div className="goal-edit">
              <label>
                <span>Applications per day</span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={targetDraft}
                  onChange={(event) => setTargetDraft(Number(event.target.value))}
                />
              </label>
              <button
                className="btn btn-ghost"
                onClick={saveGoal}
                disabled={savingGoal || targetDraft === data.goal.target}
              >
                {savingGoal ? "Saving…" : "Save goal"}
              </button>
              {goalNotice && <p className="goal-notice">{goalNotice}</p>}
            </div>
          </section>
        )}

        {loading ? (
          <div className="analytics-loading">
            <Loader2 className="spin" size={18} /> Crunching your applications…
          </div>
        ) : error ? (
          <p className="analytics-error">
            <AlertCircle size={14} /> {error}
          </p>
        ) : data ? (
          <>
            <section className="analytics-kpis">
              <article>
                <span>Applications</span>
                <strong>{data.totals.applications}</strong>
                <small>{data.totals.prepared} prepared</small>
              </article>
              <article>
                <span>Applied</span>
                <strong>{appliedOrBeyond}</strong>
                <small>{data.totals.rejected} rejected</small>
              </article>
              <article>
                <span>Interviews</span>
                <strong>{data.totals.interviews}</strong>
                <small>{data.rates.interview}% of applied</small>
              </article>
              <article>
                <span>Offers</span>
                <strong>{data.totals.offers}</strong>
                <small>{data.rates.offer}% of applied</small>
              </article>
              <article>
                <span>Avg match</span>
                <strong>{data.rates.avgMatch}%</strong>
                <small>across prepared kits</small>
              </article>
              <article>
                <span>Outreach</span>
                <strong>{data.outreach.sent}</strong>
                <small>
                  {data.outreach.opened} opened · {data.outreach.replied} replied
                </small>
              </article>
            </section>

                <section className="analytics-card analytics-excel">
                  <h2>
                    <FileSpreadsheet size={14} /> Digest apply clicks
                  </h2>
                  <div className="analytics-mini">
                    <div>
                      <span>Total clicks</span>
                      <strong>{data.excel.clicks}</strong>
                    </div>
                    <div>
                      <span>Unique roles</span>
                      <strong>{data.excel.uniqueJobs}</strong>
                    </div>
                    <div>
                      <span>Last click</span>
                      <strong>
                        {data.excel.recent[0]
                          ? new Date(
                              data.excel.recent[0].lastClickedAt,
                            ).toLocaleDateString(undefined, {
                              day: "numeric",
                              month: "short",
                            })
                          : "—"}
                      </strong>
                    </div>
                  </div>
                  {data.excel.recent.length ? (
                    <ul className="excel-click-list">
                      {data.excel.recent.map((item) => (
                        <li key={`${item.url}-${item.lastClickedAt}`}>
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noreferrer noopener"
                          >
                            {item.title || item.url} <ExternalLink size={10} />
                          </a>
                          <span>{item.company}</span>
                          <time>
                            {new Date(item.lastClickedAt).toLocaleString(undefined, {
                              day: "numeric",
                              month: "short",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </time>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="analytics-note">
                      Click an Apply link in a job-alert Excel sheet or email and it lands here.
                    </p>
                  )}
                </section>


            {data.totals.applications === 0 ? (
              <section className="analytics-empty">
                <Briefcase size={20} />
                <h2>No applications yet</h2>
                <p>
                  Prepare a kit for a role and this dashboard fills in automatically.
                </p>
                <Link to="/studio" className="btn btn-accent">
                  Find roles <ArrowUpRight size={14} />
                </Link>
              </section>
            ) : (
              <div className="analytics-grid">
                <section className="analytics-card analytics-funnel">
                  <h2>
                    <Target size={14} /> Funnel
                  </h2>
                  <div className="funnel-rows">
                    {funnel.map((item) => (
                      <div className="funnel-row" key={item.label}>
                        <span>{item.label}</span>
                        <div className="funnel-track">
                          <div
                            className="funnel-fill"
                            style={{ width: `${(item.value / funnelMax) * 100}%` }}
                          />
                        </div>
                        <strong>{item.value}</strong>
                      </div>
                    ))}
                  </div>
                  <p className="analytics-note">
                    {data.rates.interview}% of submitted applications reached an interview.
                  </p>
                </section>

                <section className="analytics-card">
                  <h2>
                    <TrendingUp size={14} /> Last 14 days
                  </h2>
                  <div className="activity-chart">
                    {data.activity.map((day) => (
                      <div className="activity-col" key={day.date}>
                        <div className="activity-bars">
                          <span
                            className="bar prepared"
                            title={`${day.prepared} prepared`}
                            style={{ height: `${(day.prepared / maxActivity) * 100}%` }}
                          />
                          <span
                            className="bar applied"
                            title={`${day.applied} applied`}
                            style={{ height: `${(day.applied / maxActivity) * 100}%` }}
                          />
                        </div>
                        <small>{day.date.slice(8)}</small>
                      </div>
                    ))}
                  </div>
                  <div className="activity-legend">
                    <span>
                      <i className="swatch prepared" /> Prepared
                    </span>
                    <span>
                      <i className="swatch applied" /> Applied
                    </span>
                  </div>
                </section>

                <section className="analytics-card analytics-sources">
                  <h2>
                    <Search size={14} /> Sources
                  </h2>
                  <table>
                    <thead>
                      <tr>
                        <th>Source</th>
                        <th>Kits</th>
                        <th>Interviews</th>
                        <th>Avg match</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.sources.map((source) => (
                        <tr key={source.source}>
                          <td>{source.label}</td>
                          <td>{source.count}</td>
                          <td>{source.interviews}</td>
                          <td>{source.avgMatch}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {data.sources.length === 0 && <p className="analytics-note">No source data yet.</p>}
                </section>

                <section className="analytics-card">
                  <h2>
                    <Mail size={14} /> Pipeline health
                  </h2>
                  <ul className="analytics-list">
                    {STATUS_LABELS.map((status) => (
                      <li key={status}>
                        <span>{status}</span>
                        <strong>{data.totals[status]}</strong>
                      </li>
                    ))}
                  </ul>
                  <div className="analytics-mini">
                    <div>
                      <span>Searches run</span>
                      <strong>{data.searches.runs}</strong>
                    </div>
                    <div>
                      <span>Roles scanned</span>
                      <strong>{data.searches.scanned}</strong>
                    </div>
                    <div>
                      <span>Shortlisted</span>
                      <strong>{data.searches.matched}</strong>
                    </div>
                  </div>
                  <h3>Outreach</h3>
                  <div className="analytics-mini">
                    <div>
                      <span>Sent</span>
                      <strong>{data.outreach.sent}</strong>
                    </div>
                    <div>
                      <span>Open rate</span>
                      <strong>{data.outreach.openRate}%</strong>
                    </div>
                    <div>
                      <span>Reply rate</span>
                      <strong>{data.outreach.replyRate}%</strong>
                    </div>
                  </div>
                  {data.companies.length > 0 && (
                    <>
                      <h3>Top companies</h3>
                      <div className="company-chips">
                        {data.companies.map((company) => (
                          <span key={company.company}>
                            {company.company} <b>{company.count}</b>
                          </span>
                        ))}
                      </div>
                    </>
                  )}
                </section>
              </div>
            )}
          </>
        ) : null}
      </main>
    </div>
  );
}
