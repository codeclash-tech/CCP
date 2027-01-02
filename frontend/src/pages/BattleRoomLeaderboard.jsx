import { useState, useEffect, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
// REMOVED: getPublicLeaderboard
import {
  getRoomLeaderboard,
  connectRoomLeaderboard,
  downloadRoomResultsExcel,
  closeRoom,
  getRoomResultDelivery,
  retryRoomResultDelivery,
} from "../services/battleRoomService";
import {
  Trophy,
  Medal,
  Clock,
  ArrowLeft,
  Users,
  XCircle,
  FileSpreadsheet,
  RefreshCw,
} from "lucide-react";

function readLeaderboardCache(roomCode, userId) {
  if (!roomCode || !userId) return null;
  try {
    const cached = JSON.parse(
      sessionStorage.getItem(`ccp:leaderboard:${userId}:${roomCode}`) || "null",
    );
    return cached?.room && Array.isArray(cached.leaderboard) ? cached : null;
  } catch {
    return null;
  }
}

function writeLeaderboardCache(roomCode, userId, data) {
  if (!roomCode || !userId) return;
  try {
    sessionStorage.setItem(
      `ccp:leaderboard:${userId}:${roomCode}`,
      JSON.stringify({
        room: data.room,
        leaderboard: data.leaderboard || [],
        isCreator: data.isCreator,
      }),
    );
  } catch (error) {
    console.warn("Unable to cache battle room leaderboard:", error.message);
  }
}

function LeaderboardSkeleton() {
  return (
    <div style={{ padding: 16 }}>
      {Array.from({ length: 5 }).map((_, i) => (
        <div
          key={i}
          style={{
            display: "flex",
            gap: 16,
            padding: "10px 0",
            borderBottom: "1px solid var(--border-color)",
          }}
        >
          {Array.from({ length: 4 }).map((_, j) => (
            <div
              key={j}
              style={{
                flex: 1,
                height: 14,
                background: "var(--bg-elevated)",
                borderRadius: 4,
                animation: "shimmer 1.5s infinite",
              }}
            />
          ))}
        </div>
      ))}
      <style>{`@keyframes shimmer { 0% { opacity: 0.3; } 50% { opacity: 0.6; } 100% { opacity: 0.3; } }`}</style>
    </div>
  );
}

function getRankDisplay(rank) {
  if (rank === 1)
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
        <Trophy size={16} color="var(--color-warning)" /> #1st
      </div>
    );
  if (rank === 2)
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
        <Medal size={16} color="#c0c0c0" /> #2nd
      </div>
    );
  if (rank === 3)
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
        <Medal size={16} color="#cd7f32" /> #3rd
      </div>
    );
  return "#" + rank;
}

export default function BattleRoomLeaderboard() {
  const { roomCode } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const userId = user?.id || user?._id;
  const cachedLeaderboard = readLeaderboardCache(roomCode, userId);

  const [room, setRoom] = useState(cachedLeaderboard?.room || null);
  const [leaderboard, setLeaderboard] = useState(
    cachedLeaderboard?.leaderboard || [],
  );
  const [loading, setLoading] = useState(!cachedLeaderboard);
  const [error, setError] = useState("");
  const [liveStatus, setLiveStatus] = useState("Connecting to live leaderboard...");
  const [successMessage, setSuccessMessage] = useState("");
  const [isCreator, setIsCreator] = useState(
    cachedLeaderboard?.isCreator || false,
  );
  const [closing, setClosing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [retryingDelivery, setRetryingDelivery] = useState(false);
  const [resultDelivery, setResultDelivery] = useState(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const loadedRoomCodeRef = useRef(null);
  const loadedDeliveryRoomRef = useRef(null);
  const hasLoadedDataRef = useRef(false);
  const completedTeams = leaderboard.filter(
    (row) => row.status === "COMPLETED",
  ).length;
  const activeTeams = leaderboard.filter((row) =>
    ["PENDING", "PROCESSING"].includes(row.status),
  ).length;

  useEffect(() => {
    let active = true;
    let requestInFlight = false;
    const isNewRoom = loadedRoomCodeRef.current !== roomCode;
    if (isNewRoom) {
      loadedRoomCodeRef.current = roomCode;
      loadedDeliveryRoomRef.current = null;
      const cached = readLeaderboardCache(roomCode, userId);
      hasLoadedDataRef.current = Boolean(cached);
      setRoom(cached?.room || null);
      setLeaderboard(cached?.leaderboard || []);
      setIsCreator(cached?.isCreator || false);
      setResultDelivery(null);
      setError("");
      setLoading(!cached);
    }
    let fallbackInterval;
    let stopSocket;

    const loadLeaderboard = async () => {
      if (requestInFlight) return;
      requestInFlight = true;
      try {
        const data = await getRoomLeaderboard(roomCode);
        if (!active) return;
        setRoom(data.room);
        setLeaderboard(data.leaderboard || []);
        setIsCreator(data.isCreator);
        writeLeaderboardCache(roomCode, userId, data);
        setError("");
        hasLoadedDataRef.current = true;
        if (
          data.isCreator &&
          data.room?.status === "CLOSED" &&
          loadedDeliveryRoomRef.current !== roomCode
        ) {
          const delivery = await getRoomResultDelivery(roomCode);
          if (active) {
            setResultDelivery(delivery);
            loadedDeliveryRoomRef.current = roomCode;
          }
        } else {
          setResultDelivery(null);
        }
      } catch (err) {
        if (active && /not found/i.test(err.message || "")) {
          if (!hasLoadedDataRef.current) {
            setError("This battle room is no longer available.");
          }
          return;
        }
        if (active && !hasLoadedDataRef.current) {
          setError(err.message || "Failed to load leaderboard.");
        }
      } finally {
        requestInFlight = false;
        if (active) setLoading(false);
      }
    };

    loadLeaderboard();
    const enableFallback = (socketError) => {
      if (!active) return;
      setLiveStatus("Live updates unavailable; refreshing periodically.");
      if (!fallbackInterval) {
        fallbackInterval = setInterval(() => {
          if (document.visibilityState === "visible") loadLeaderboard();
        }, 10000);
      }
      if (!hasLoadedDataRef.current) {
        setError(socketError.message || "Live leaderboard connection failed.");
      }
    };
    stopSocket = connectRoomLeaderboard(roomCode, {
      onData: (data) => {
        if (!active) return;
        if (fallbackInterval) {
          clearInterval(fallbackInterval);
          fallbackInterval = null;
        }
        setRoom(data.room);
        setLeaderboard(data.leaderboard || []);
        setIsCreator(data.isCreator);
        writeLeaderboardCache(roomCode, userId, data);
        setLiveStatus("Live updates connected");
        setError("");
        hasLoadedDataRef.current = true;
        if (
          data.isCreator &&
          data.room?.status === "CLOSED" &&
          loadedDeliveryRoomRef.current !== roomCode
        ) {
          getRoomResultDelivery(roomCode)
            .then((delivery) => {
              if (!active) return;
              setResultDelivery(delivery);
              loadedDeliveryRoomRef.current = roomCode;
            })
            .catch((deliveryError) => {
              if (active) setError(deliveryError.message || "Could not load certificate delivery status.");
            });
        }
      },
      onError: enableFallback,
    });

    const refreshOnReturn = () => {
      if (document.visibilityState === "visible") loadLeaderboard();
    };
    document.addEventListener("visibilitychange", refreshOnReturn);
    return () => {
      active = false;
      clearInterval(fallbackInterval);
      stopSocket?.();
      document.removeEventListener("visibilitychange", refreshOnReturn);
    };
  }, [navigate, roomCode, refreshVersion, userId]);

  const handleCloseRoom = async () => {
    if (
      !window.confirm(
        "Are you sure you want to close this Battle Room? Participants will no longer be able to continue.",
      )
    )
      return;
    setClosing(true);
    setError("");
    setSuccessMessage("");
    try {
      const data = await closeRoom(roomCode);
      setSuccessMessage(data.message || "Room closed and results were sent.");
      setRefreshVersion((version) => version + 1);
    } catch (err) {
      setError(err.message || "Failed to close room.");
    } finally {
      setClosing(false);
    }
  };

  const handleRetryDelivery = async () => {
    setRetryingDelivery(true);
    setError("");
    setSuccessMessage("");
    try {
      const data = await retryRoomResultDelivery(roomCode);
      setSuccessMessage(data.message || "Result delivery retry finished.");
      setRefreshVersion((version) => version + 1);
    } catch (err) {
      setError(err.message || "Failed to retry result delivery.");
    } finally {
      setRetryingDelivery(false);
    }
  };

  const handleDownloadResults = async () => {
    setDownloading(true);
    setError("");
    try {
      const file = await downloadRoomResultsExcel(roomCode);
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = `room-results-${roomCode}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err.message || "Failed to download room results.");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      className="leaderboard-page"
      style={{
        padding: "24px 32px",
        margin: "0 auto",
        width: "100%",
        boxSizing: "border-box",
        fontFamily: "var(--font-ui)",
      }}
    >
      <div
        style={{
          marginBottom: 24,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div>
          <h1
            style={{
              color: "var(--text-primary)",
              fontSize: 20,
              fontFamily: "var(--font-ui)",
              margin: "0 0 4px",
              fontWeight: 700,
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            Battle Room Leaderboard
          </h1>
          <p
            style={{
              color: "var(--text-muted)",
              fontSize: 13,
              fontFamily: "var(--font-ui)",
              margin: 0,
            }}
          >
            Room Key:{" "}
            <span
              style={{
                color: "var(--color-warning)",
                fontWeight: 700,
                letterSpacing: 3,
                fontFamily: "var(--font-code)",
              }}
            >
              {roomCode}
            </span>
            {room && room.status ? (
              <span
                style={{
                  marginLeft: 12,
                  color:
                    room.status === "ACTIVE"
                      ? "var(--color-success)"
                      : room.status === "CLOSED"
                        ? "var(--color-danger)"
                        : "var(--color-warning)",
                  fontWeight: 600,
                  fontSize: 12,
                }}
              >
                {room.status}
              </span>
            ) : null}
            {room && room.participantCount > 0 ? (
              <span
                style={{
                  marginLeft: 12,
                  color: "var(--text-muted)",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <Users size={13} />
                {room.participantCount} participants
              </span>
            ) : null}
            {room && room.timeLimit ? (
              <span
                style={{
                  marginLeft: 12,
                  color: "var(--text-muted)",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <Clock size={13} />
                {room.scheduledDate && room.startTime && room.endTime
                  ? `${new Intl.DateTimeFormat(undefined, {
                      timeZone: room.timezone || "UTC",
                      dateStyle: "short",
                      timeStyle: "short",
                    }).format(new Date(room.startTime))} – ${new Intl.DateTimeFormat(undefined, {
                      timeZone: room.timezone || "UTC",
                      dateStyle: "short",
                      timeStyle: "short",
                    }).format(new Date(room.endTime))}`
                  : `${room.timeLimit} ${room.timeLimitUnit || "minutes"}`}
              </span>
            ) : null}
          </p>
          <div
            role="status"
            style={{
              color: liveStatus === "Live updates connected" ? "var(--color-success)" : "var(--text-muted)",
              fontSize: 11,
              marginTop: 6,
            }}
          >
            <span aria-hidden="true">● </span>{liveStatus}
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {isCreator ? (
            <button
              onClick={handleDownloadResults}
              disabled={downloading}
              className="btn-secondary"
              style={{
                padding: "8px 16px",
                fontSize: 12,
                opacity: downloading ? 0.65 : 1,
                cursor: downloading ? "wait" : "pointer",
              }}
              title="Download the participant ranks and scores as an Excel workbook"
            >
              <FileSpreadsheet size={13} />
              {downloading ? "Downloading..." : "Download results (Excel)"}
            </button>
          ) : null}
          {isCreator && room && room.status === "ACTIVE" ? (
            <button
              onClick={handleCloseRoom}
              disabled={closing}
              style={{
                background: closing ? "var(--bg-hover)" : "var(--color-danger)",
                color: "#fff",
                border: "none",
                padding: "8px 16px",
                borderRadius: 6,
                fontSize: 12,
                fontFamily: "var(--font-ui)",
                fontWeight: 600,
                cursor: closing ? "not-allowed" : "pointer",
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <XCircle size={13} />
              {closing ? "Closing..." : "End Battle"}
            </button>
          ) : null}
          {isCreator && room?.status === "CLOSED" ? (
            <>
              {resultDelivery ? (
                <span
                  style={{
                    alignSelf: "center",
                    color: "var(--text-muted)",
                    fontSize: 12,
                  }}
                  aria-live="polite"
                >
                  Certificate emails:{" "}
                  {resultDelivery.counts?.SENT || 0} sent,{" "}
                  {resultDelivery.counts?.FAILED || 0} failed.
                </span>
              ) : null}
              {resultDelivery?.counts?.FAILED > 0 ? (
                <button
                  onClick={handleRetryDelivery}
                  disabled={retryingDelivery}
                  className="btn-secondary"
                  style={{
                    padding: "8px 16px",
                    fontSize: 12,
                    opacity: retryingDelivery ? 0.65 : 1,
                  }}
                >
                  <RefreshCw size={13} />
                  {retryingDelivery ? "Retrying..." : "Retry failed certificate emails"}
                </button>
              ) : null}
            </>
          ) : null}
          <button
            onClick={() => {
              if (
                room &&
                (room.status === "ACTIVE" || room.status === "UPCOMING")
              ) {
                navigate("/battle-room/" + roomCode + "/challenge");
              } else {
                navigate("/battle-room");
              }
            }}
            className="btn-secondary"
            style={{ padding: "8px 16px", fontSize: 12 }}
          >
            <ArrowLeft size={13} />
            {room && room.status === "ACTIVE"
              ? "Back to Battle"
              : "Back to Rooms"}
          </button>
        </div>
      </div>

      {successMessage && (
        <div
          role="status"
          style={{
            color: "var(--color-success)",
            background: "rgba(46, 160, 67, 0.1)",
            border: "1px solid rgba(46, 160, 67, 0.3)",
            borderRadius: 8,
            padding: "10px 12px",
            marginBottom: 16,
            fontSize: 13,
          }}
        >
          {successMessage}
        </div>
      )}

      {isCreator && !loading && !error && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
            gap: 10,
            marginBottom: 14,
          }}
        >
          {[
            ["Joined teams", leaderboard.length],
            ["Completed", completedTeams],
            ["In progress", activeTeams],
          ].map(([label, count]) => (
            <div
              key={label}
              style={{
                padding: "12px 14px",
                border: "1px solid var(--border-color)",
                borderRadius: 10,
                background: "var(--bg-elevated)",
              }}
            >
              <span
                style={{
                  display: "block",
                  color: "var(--text-muted)",
                  fontSize: 11,
                }}
              >
                {label}
              </span>
              <strong
                style={{
                  display: "block",
                  marginTop: 4,
                  color: "var(--text-primary)",
                  fontSize: 20,
                }}
              >
                {count}
              </strong>
            </div>
          ))}
        </div>
      )}

      {/* Leaderboard table */}
      {loading ? (
        <LeaderboardSkeleton />
      ) : error ? (
        <div style={{ color: "var(--color-danger)" }}>
          {error}
        </div>
      ) : (
        <div
          className="leaderboard-table-scroll"
          style={{
            background: "var(--bg-elevated)",
            border: "1px solid var(--border-color)",
            borderRadius: 12,
            overflowX: "auto",
          }}
        >
          <style>{`
            @media (max-width: 760px) {
              .leaderboard-table-scroll { overflow-x: visible !important; }
              .leaderboard-grid-header { display: none !important; }
              .leaderboard-grid-row {
                grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
                min-width: 0 !important;
                align-items: start !important;
                gap: 10px !important;
              }
              .leaderboard-grid-row > div:nth-child(2) {
                grid-column: 1 / -1;
                white-space: normal !important;
                overflow: visible !important;
                text-overflow: unset !important;
                overflow-wrap: anywhere;
              }
              .leaderboard-grid-row > div:nth-child(3)::before,
              .leaderboard-grid-row > div:nth-child(4)::before,
              .leaderboard-grid-row > div:nth-child(5)::before,
              .leaderboard-grid-row > div:nth-child(6)::before,
              .leaderboard-grid-row > div:nth-child(7)::before {
                display: block;
                margin-bottom: 5px;
                color: var(--text-muted);
                font-size: 9px;
                font-weight: 600;
                text-align: left;
                text-transform: uppercase;
              }
              .leaderboard-grid-row > div:nth-child(3)::before { content: "Score"; }
              .leaderboard-grid-row > div:nth-child(4)::before { content: "Solved"; }
              .leaderboard-grid-row > div:nth-child(5)::before { content: "Test cases"; }
              .leaderboard-grid-row > div:nth-child(6)::before { content: "Status"; }
              .leaderboard-grid-row > div:nth-child(7) {
                grid-column: 1 / -1;
              }
              .leaderboard-grid-row > div:nth-child(7)::before {
                content: "Attempts by question";
              }
            }
          `}</style>
          <div
            className="leaderboard-grid-header"
            style={{
              padding: "14px 16px",
              borderBottom: "1px solid var(--border-color)",
              color: "var(--text-primary)",
              fontSize: 14,
              fontFamily: "var(--font-ui)",
              fontWeight: 600,
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <Trophy size={15} color="var(--color-warning)" />
            Battle Room Leaderboard
            <span
              style={{
                fontSize: 11,
                color: "var(--text-muted)",
                fontWeight: 400,
                marginLeft: "auto",
              }}
            >
              {leaderboard.length} participant
              {leaderboard.length === 1 ? "" : "s"}
            </span>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns:
                "60px minmax(240px, 1.4fr) 90px 90px 110px 110px minmax(240px, 1.5fr)",
              minWidth: 1050,
              gap: 12,
              padding: "8px 16px",
              borderBottom: "1px solid var(--border-color)",
              background: "var(--bg-card)",
              fontSize: 11,
              fontFamily: "var(--font-ui)",
              color: "var(--text-muted)",
              textTransform: "uppercase",
              letterSpacing: "0.5px",
            }}
          >
            <div style={{ textAlign: "center" }}>Rank</div>
            <div>Team / participant</div>
            <div style={{ textAlign: "right" }}>Score</div>
            <div style={{ textAlign: "center" }}>Solved</div>
            <div style={{ textAlign: "center" }}>Test cases</div>
            <div style={{ textAlign: "center" }}>Status</div>
            <div>Attempts by question</div>
          </div>

          {leaderboard.length === 0 ? (
            <div
              style={{
                padding: 32,
                textAlign: "center",
                color: "var(--text-muted)",
                fontFamily: "var(--font-ui)",
                fontSize: 13,
              }}
            >
              No participants have joined this battle yet.
            </div>
          ) : (
            leaderboard.map((row) => (
              <div
                key={row.userId || row.rank}
                className="leaderboard-grid-row"
                style={{
                  display: "grid",
                  gridTemplateColumns:
                    "60px minmax(240px, 1.4fr) 90px 90px 110px 110px minmax(240px, 1.5fr)",
                  minWidth: 1050,
                  gap: 12,
                  padding: "10px 16px",
                  borderBottom: "1px solid var(--border-color)",
                  background: row.isCurrentUser
                    ? "var(--accent-blue-soft)"
                    : "transparent",
                  alignItems: "center",
                  fontSize: 13,
                  fontFamily: "var(--font-ui)",
                }}
              >
                <div
                  style={{
                    color:
                      row.rank <= 3
                        ? "var(--color-warning)"
                        : "var(--text-muted)",
                    fontWeight: row.rank <= 3 ? 700 : 400,
                    textAlign: "center",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 4,
                  }}
                >
                  {getRankDisplay(row.rank)}
                </div>
                <div
                  style={{
                    color: row.isCurrentUser
                      ? "var(--accent-blue-bright)"
                      : "var(--text-primary)",
                    fontWeight: row.isCurrentUser ? 600 : 400,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {row.teamName || row.name}
                  {row.isCurrentUser && (
                    <span
                      style={{
                        color: "var(--text-faint)",
                        fontSize: 10,
                        marginLeft: 6,
                      }}
                    >
                      (you)
                    </span>
                  )}
                  {row.teamName && row.name && (
                    <div
                      style={{
                        color: "var(--text-muted)",
                        fontSize: 10,
                        fontWeight: 400,
                        whiteSpace: "normal",
                        marginTop: 4,
                      }}
                    >
                      Lead: {row.name}
                    </div>
                  )}
                  {row.teammateNames?.length > 0 && (
                    <div
                      style={{
                        color: "var(--text-muted)",
                        fontSize: 10,
                        fontWeight: 400,
                        whiteSpace: "normal",
                        marginTop: 4,
                      }}
                    >
                      Teammates: {row.teammateNames.join(", ")}
                    </div>
                  )}
                  {isCreator && (
                    <div
                      style={{
                        marginTop: 4,
                        color: "var(--text-muted)",
                        fontSize: 10,
                        fontWeight: 400,
                        whiteSpace: "normal",
                        overflowWrap: "anywhere",
                      }}
                    >
                      {row.participantEmail || "Email unavailable"}
                      {row.organization ? ` · ${row.organization}` : ""}
                      {row.joinedAt
                        ? ` · Joined ${new Date(row.joinedAt).toLocaleString()}`
                        : ""}
                    </div>
                  )}
                </div>
                <div
                  style={{
                    color: "var(--accent-blue-bright)",
                    textAlign: "right",
                    fontWeight: 600,
                  }}
                >
                  {Math.round(row.totalScore)}
                </div>
                <div
                  style={{ color: "var(--text-muted)", textAlign: "center" }}
                >
                  {row.solvedCount || 0}/{room?.questionCount || row.totalQuestions}
                </div>
                <div style={{ color: "var(--text-muted)", textAlign: "center" }}>
                  {row.totalPassed || 0}/{row.totalTestCases || 0}
                </div>
                <div style={{ textAlign: "center" }}>
                  <span
                    style={{
                      display: "inline-block",
                      padding: "4px 7px",
                      borderRadius: 999,
                      background:
                        row.status === "COMPLETED"
                          ? "rgba(34, 197, 94, 0.12)"
                          : row.status === "DISQUALIFIED"
                            ? "rgba(218, 54, 51, 0.12)"
                            : "var(--bg-card)",
                      color:
                        row.status === "COMPLETED"
                          ? "var(--color-success)"
                          : row.status === "DISQUALIFIED"
                            ? "var(--color-danger)"
                            : "var(--text-muted)",
                      fontSize: 10,
                    }}
                  >
                    {String(row.status || "PENDING").replace(/_/g, " ")}
                  </span>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {(row.attemptsByQuestion || []).map((attempt, index) => (
                    <span
                      key={attempt.questionId}
                      title={`${attempt.questionTitle}: ${attempt.attempts} attempt(s)`}
                      style={{
                        color: "var(--text-secondary)",
                        background: "var(--bg-card)",
                        border: "1px solid var(--border-color)",
                        borderRadius: 6,
                        padding: "4px 7px",
                        fontSize: 10,
                      }}
                    >
                      Q{index + 1}: {attempt.attempts}
                    </span>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

    </div>
  );
}
