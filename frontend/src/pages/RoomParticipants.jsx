import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import {
  RefreshCw,
  Users,
  Trophy,
  CheckCircle2,
  XCircle,
  Clock,
  Search,
  Download,
} from "lucide-react";
import { getRoomParticipants } from "../services/battleRoomService";
import PageSkeleton from "../components/layout/PageSkeleton";
import "./WeeklyAdminAssessment.css";
import "./RoomParticipants.css";

const STATUS_LABELS = {
  PENDING: "Not started",
  PROCESSING: "In progress",
  COMPLETED: "Completed",
  DISQUALIFIED: "Disqualified",
};

function normalizeStatus(status) {
  return STATUS_LABELS[status] || status || "Not started";
}

function statusTone(status) {
  if (status === "COMPLETED") return "success";
  if (status === "DISQUALIFIED") return "danger";
  if (status === "PROCESSING") return "warning";
  return "muted";
}

function formatWhen(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export default function RoomParticipants() {
  const { roomCode } = useParams();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await getRoomParticipants(roomCode);
      setData(result);
    } catch (loadError) {
      setError(loadError.message || "Could not load room participants.");
    } finally {
      setLoading(false);
    }
  }, [roomCode]);

  useEffect(() => {
    load();
  }, [load]);

  const participants = useMemo(() => data?.participants || [], [data]);

  const stats = useMemo(() => {
    const total = participants.length;
    const completed = participants.filter(
      (p) => p.status === "COMPLETED",
    ).length;
    const disqualified = participants.filter(
      (p) => p.status === "DISQUALIFIED",
    ).length;
    const notStarted = participants.filter(
      (p) => p.status === "PENDING" || p.status === "PROCESSING",
    ).length;
    return { total, completed, disqualified, notStarted };
  }, [participants]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return participants
      .filter((p) => {
        if (statusFilter !== "ALL" && p.status !== statusFilter) return false;
        if (!q) return true;
        return [
          p.participantName,
          p.participantEmail,
          p.participantOrganization,
          p.teamName,
        ]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(q));
      })
      .sort((a, b) => Number(b.totalScore || 0) - Number(a.totalScore || 0));
  }, [participants, query, statusFilter]);

  const handleExportCsv = () => {
    const header = [
      "Rank",
      "Name",
      "Team",
      "Email",
      "Organization",
      "Status",
      "Score",
      "Passed",
      "Total",
      "Submitted",
    ];
    const rows = filtered.map((p, index) => [
      index + 1,
      p.participantName || "",
      p.teamName || "",
      p.participantEmail || "",
      p.participantOrganization || "",
      normalizeStatus(p.status),
      Number(p.totalScore || 0).toFixed(2),
      p.totalPassed ?? "",
      p.totalQuestions ?? "",
      p.submittedAt ? new Date(p.submittedAt).toISOString() : "",
    ]);
    const escape = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const csv = [header, ...rows]
      .map((row) => row.map(escape).join(","))
      .join("\n");
    const blob = new Blob([`\uFEFF${csv}`], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `room-${roomCode}-participants.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (loading && !data) {
    return (
      <PageSkeleton
        className="page-container"
        label="Loading room participants"
      />
    );
  }

  return (
    <main className="rp-page">
      <header className="rp-header">
        <div>
          <p className="about-eyebrow">BATTLE ROOM · {roomCode}</p>
          <h1>{data?.room?.title || "Participants"}</h1>
          <p className="rp-subtitle">
            Monitor who solved the battle and their scores. Only people with the
            shared room key can join.
          </p>
        </div>
        <div className="rp-header-actions">
          <button
            type="button"
            className="btn-secondary"
            onClick={load}
            disabled={loading}
          >
            <RefreshCw size={14} className={loading ? "rp-spin" : ""} />
            Refresh
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
            title="Export the visible participants to CSV"
          >
            <Download size={14} />
            Export CSV
          </button>
        </div>
      </header>

      {error && (
        <p role="alert" className="weekly-admin-alert">
          {error}
        </p>
      )}

      <section className="rp-stats">
        <div className="rp-stat rp-stat-total">
          <span className="rp-stat-icon">
            <Users size={18} />
          </span>
          <div>
            <strong>{stats.total}</strong>
            <span>Joined</span>
          </div>
        </div>
        <div className="rp-stat rp-stat-success">
          <span className="rp-stat-icon">
            <CheckCircle2 size={18} />
          </span>
          <div>
            <strong>{stats.completed}</strong>
            <span>Completed</span>
          </div>
        </div>
        <div className="rp-stat rp-stat-warning">
          <span className="rp-stat-icon">
            <Clock size={18} />
          </span>
          <div>
            <strong>{stats.notStarted}</strong>
            <span>In progress / waiting</span>
          </div>
        </div>
        <div className="rp-stat rp-stat-danger">
          <span className="rp-stat-icon">
            <XCircle size={18} />
          </span>
          <div>
            <strong>{stats.disqualified}</strong>
            <span>Disqualified</span>
          </div>
        </div>
      </section>

      <section className="rp-card">
        <div className="rp-card-head">
          <h2>
            <Trophy size={17} /> Participants
            <span className="rp-count">{filtered.length}</span>
          </h2>
          <div className="rp-controls">
            <div className="rp-search">
              <Search size={14} />
              <input
                type="search"
                placeholder="Search name, email, team, organization"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label="Search participants"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              aria-label="Filter by status"
            >
              <option value="ALL">All statuses</option>
              <option value="COMPLETED">Completed</option>
              <option value="PROCESSING">In progress</option>
              <option value="PENDING">Not started</option>
              <option value="DISQUALIFIED">Disqualified</option>
            </select>
          </div>
        </div>

        {filtered.length === 0 ? (
          <p className="rp-empty">
            {participants.length === 0
              ? "No participants have joined this room yet."
              : "No participants match your filters."}
          </p>
        ) : (
          <div className="rp-table-wrap">
            <table className="rp-table">
              <thead>
                <tr>
                  <th className="rp-col-rank">#</th>
                  <th>Participant</th>
                  <th>Team</th>
                  <th>Organization</th>
                  <th>Status</th>
                  <th className="rp-col-score">Score</th>
                  <th className="rp-col-tests">Solved</th>
                  <th>Submitted</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((participant, index) => (
                  <tr key={participant._id || participant.userId}>
                    <td className="rp-col-rank">{index + 1}</td>
                    <td>
                      <div className="rp-participant">
                        <strong>{participant.participantName || "—"}</strong>
                        <span>{participant.participantEmail || "—"}</span>
                      </div>
                    </td>
                    <td>
                      {participant.teamName ? (
                        <span className="rp-team">{participant.teamName}</span>
                      ) : (
                        <span className="rp-muted">—</span>
                      )}
                    </td>
                    <td>{participant.participantOrganization || "—"}</td>
                    <td>
                      <span
                        className={`rp-status rp-status-${statusTone(participant.status)}`}
                      >
                        {normalizeStatus(participant.status)}
                      </span>
                    </td>
                    <td className="rp-col-score">
                      <strong>
                        {Number(participant.totalScore || 0).toFixed(2)}
                      </strong>
                    </td>
                    <td className="rp-col-tests">
                      {participant.status === "COMPLETED" ||
                      participant.status === "DISQUALIFIED"
                        ? `${participant.totalPassed ?? 0}/${participant.totalQuestions ?? 0}`
                        : "—"}
                    </td>
                    <td className="rp-muted">
                      {formatWhen(participant.submittedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
