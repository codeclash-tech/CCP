import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Bookmark,
  BookmarkCheck,
  CheckCircle2,
  Brain,
  BookOpen,
  Building2,
  ListChecks,
  LockKeyhole,
  Swords,
  Trophy,
  ArrowRight,
  Timer,
  Users,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import api from "../services/api";
import { getDiscoverableRooms } from "../services/battleRoomService";
import PageSkeleton from "../components/layout/PageSkeleton";
import { isDesktopRuntime } from "../utils/desktopDownload";
import {
  challengeTypeLabel,
  savedChallengeIds,
  toggleSavedChallenge,
} from "../utils/challengeCards";
import "./Challenges.css";

function formatDeadline(value) {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  return sameDay
    ? date.toLocaleTimeString("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
      })
    : date.toLocaleString("en-IN", {
        dateStyle: "medium",
        timeStyle: "short",
      });
}

function getRoomStatus(room, now = Date.now()) {
  const start = room.startDate || room.startTime;
  const end = room.endDate || room.endTime;
  const startMs = start ? new Date(start).getTime() : NaN;
  const endMs = end ? new Date(end).getTime() : NaN;
  if (Number.isFinite(startMs) && startMs > now) return "Upcoming";
  if (room.status === "CLOSED" || (Number.isFinite(endMs) && endMs <= now)) {
    return "Completed";
  }
  return "Live";
}

function getRoomSchedule(room) {
  const start = room.startDate || room.startTime;
  const end = room.endDate || room.endTime;
  const startMs = start ? new Date(start).getTime() : NaN;
  if (Number.isFinite(startMs) && startMs > Date.now()) {
    return `Starts ${formatDeadline(start)}`;
  }
  const formattedEnd = formatDeadline(end);
  return formattedEnd ? `Ends ${formattedEnd}` : "Open now";
}

export function PremiumChallengeCard({
  assessment,
  saved,
  onToggleSave,
  onOpen,
  enterLabel = "Start challenge",
}) {
  const type = challengeTypeLabel(assessment);
  const deadline = formatDeadline(assessment.scheduleEndAt);
  const TypeIcon =
    type === "MCQ" ? ListChecks : type === "Coding" ? Brain : BookOpen;
  return (
    <article className="cc-card">
      <div className="cc-card-head">
        <span className="cc-card-kind">
          <TypeIcon size={13} aria-hidden="true" />
          {type}
        </span>
        <button
          type="button"
          aria-pressed={Boolean(saved)}
          aria-label={saved ? "Remove from saved" : "Save challenge to top"}
          className={`cc-card-save${saved ? " is-saved" : ""}`}
          onClick={(event) => {
            event.stopPropagation();
            onToggleSave(assessment.id);
          }}
        >
          {saved ? <BookmarkCheck size={14} /> : <Bookmark size={14} />}
          {saved ? "Saved" : "Save"}
        </button>
      </div>
      <h3 className="cc-card-title">{assessment.title}</h3>
      <p className="cc-card-desc">
        {assessment.description ||
          assessment.courseTitle ||
          "Sharpen your skills with this timed evaluation."}
      </p>
      <div className="cc-card-meta">
        {deadline && (
          <span className="cc-card-chip">
            <Timer size={12} aria-hidden="true" />
            Ends {deadline}
          </span>
        )}
        <span className="cc-card-chip">
          <CheckCircle2 size={12} aria-hidden="true" />
          Free
        </span>
        <button
          type="button"
          className="cc-card-enter"
          onClick={() => onOpen(assessment)}
        >
          {enterLabel}
          <ArrowRight size={14} aria-hidden="true" />
        </button>
      </div>
    </article>
  );
}

export default function Challenges() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isDesktop = isDesktopRuntime();
  const userKey = user?.id || user?._id || user?.email || "user";
  const [daily, setDaily] = useState(null);
  const [strictAssessments, setStrictAssessments] = useState([]);
  const [battleRooms, setBattleRooms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [battleRoomsError, setBattleRoomsError] = useState("");
  const [savedIds, setSavedIds] = useState(() => savedChallengeIds(userKey));

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [dailyResult, strictResult, battleRoomsResult] =
        await Promise.allSettled([
          api.get("/weekly-assessments/current"),
          api.get("/learning-strict/assessments"),
          getDiscoverableRooms(),
        ]);
      if (
        dailyResult.status === "fulfilled" &&
        dailyResult.value.data?.cycle &&
        dailyResult.value.data?.question
      ) {
        setDaily(dailyResult.value.data);
      } else {
        setDaily(null);
      }
      if (strictResult.status === "fulfilled") {
        setStrictAssessments(strictResult.value.data.assessments || []);
      }
      if (battleRoomsResult.status === "fulfilled") {
        setBattleRooms(battleRoomsResult.value.rooms || []);
        setBattleRoomsError("");
      } else {
        setBattleRoomsError(
          battleRoomsResult.reason?.message ||
            "Could not load organisation challenges.",
        );
      }
      setError("");
    } catch (loadError) {
      if (!silent) setError(loadError.message || "Could not load challenges.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const interval = window.setInterval(() => load(true), 30_000);
    return () => window.clearInterval(interval);
  }, [load]);

  const toggleSave = (id) => {
    setSavedIds(toggleSavedChallenge(userKey, id, savedIds));
  };

  const orderedAssessments = useMemo(() => {
    const list = [...strictAssessments];
    list.sort((left, right) => {
      const savedDiff =
        Number(savedIds.has(String(right.id))) -
        Number(savedIds.has(String(left.id)));
      if (savedDiff) return savedDiff;
      const leftEnd = left.scheduleEndAt ? new Date(left.scheduleEndAt) : 0;
      const rightEnd = right.scheduleEndAt ? new Date(right.scheduleEndAt) : 0;
      return leftEnd - rightEnd;
    });
    return list;
  }, [strictAssessments, savedIds]);

  return (
    <main className="challenges-page">
      <header className="challenges-header">
        <h1>Challenges</h1>
      </header>

      {error && (
        <p className="weekly-error" role="alert">
          {error}
        </p>
      )}

      {loading ? (
        <PageSkeleton compact label="Loading challenges" rows={3} />
      ) : (
        <>
          {daily && (
            <section
              className="challenges-gold-card"
              role="button"
              tabIndex={0}
              aria-label="Start Today's Cogniclash Challenge"
              onClick={() => navigate("/weekly-assessment")}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  navigate("/weekly-assessment");
                }
              }}
            >
              <div className="challenges-gold-shine" aria-hidden="true" />
              <div className="challenges-gold-content">
                <span className="challenges-gold-badge">
                  <LockKeyhole size={15} aria-hidden="true" />
                  TODAY&apos;S Cogniclash CHALLENGE
                </span>
                <h2>{daily.cycle?.name || "Today's Cogniclash Challenge"}</h2>
                <p>
                  One challenge. One day. Compete against every organisation and
                  coder on the platform — the leaderboard resets at midnight.
                </p>
                <div className="challenges-gold-footer">
                  <span className="challenges-gold-cta">
                    Start today&apos;s challenge
                    <ArrowRight size={15} aria-hidden="true" />
                  </span>
                  {daily.cycle?.endAt && (
                    <span className="challenges-gold-timer">
                      <Timer size={14} aria-hidden="true" />
                      Closes{" "}
                      {new Date(daily.cycle.endAt).toLocaleTimeString("en-IN", {
                        hour: "2-digit",
                        minute: "2-digit",
                        timeZone: "Asia/Kolkata",
                      })}
                    </span>
                  )}
                </div>
              </div>
              <Trophy
                className="challenges-gold-trophy"
                size={96}
                aria-hidden="true"
              />
            </section>
          )}

          {battleRoomsError && (
            <p className="weekly-error" role="alert">
              {battleRoomsError}
            </p>
          )}

          {battleRooms.length > 0 && (
            <section className="challenges-battles">
              <h2>Organisation battles</h2>
              <div className="challenges-battle-grid">
                {battleRooms.map((room) => {
                  const status = getRoomStatus(room);
                  return (
                    <article
                      className="cc-card challenge-room-card"
                      key={room.id || room.roomCode}
                    >
                      <div className="cc-card-head">
                        <span className="cc-card-kind">
                          <Swords size={13} aria-hidden="true" />
                          Battle room
                        </span>
                        <span className="cc-card-chip">{status}</span>
                      </div>
                      <h3 className="cc-card-title">{room.title}</h3>
                      <p className="cc-card-desc">
                        {room.description ||
                          "Join this organisation-hosted challenge."}
                      </p>
                      <div className="cc-card-meta">
                        <span className="cc-card-chip">
                          <Building2 size={12} aria-hidden="true" />
                          {room.organization || "Organisation"}
                        </span>
                        <span className="cc-card-chip">
                          <Users size={12} aria-hidden="true" />
                          {room.teamCapacity === 1
                            ? "Individual"
                            : `Up to ${room.teamCapacity || 1} per team`}
                        </span>
                        <span className="cc-card-chip">
                          <BookOpen size={12} aria-hidden="true" />
                          {room.questionCount || 0} questions
                        </span>
                        <span className="cc-card-chip">
                          <Timer size={12} aria-hidden="true" />
                          {getRoomSchedule(room)}
                        </span>
                        <button
                          type="button"
                          className="cc-card-enter"
                          onClick={() =>
                            navigate("/battle-room", {
                              state: { joinRoomCode: room.roomCode },
                            })
                          }
                        >
                          Join challenge
                          <ArrowRight size={14} aria-hidden="true" />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {orderedAssessments.length > 0 && (
            <section className="challenges-battles">
              <h2>All challenges</h2>
              <div className="challenges-battle-grid">
                {orderedAssessments.map((assessment) => (
                  <PremiumChallengeCard
                    key={assessment.id}
                    assessment={assessment}
                    saved={savedIds.has(String(assessment.id))}
                    onToggleSave={toggleSave}
                    onOpen={() =>
                      navigate(
                        isDesktop
                          ? `/strict-assessment/${assessment.id}`
                          : `/install-desktop?from=strict-assessment`,
                      )
                    }
                  />
                ))}
              </div>
            </section>
          )}

          {!daily &&
            battleRooms.length === 0 &&
            orderedAssessments.length === 0 &&
            !battleRoomsError &&
            !error && (
              <p className="challenges-battles-empty">
                No challenges are available right now. Check back soon.
              </p>
            )}
        </>
      )}
    </main>
  );
}
