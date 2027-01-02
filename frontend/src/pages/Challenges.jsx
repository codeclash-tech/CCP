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
  X,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import api from "../services/api";
import {
  getDiscoverableRooms,
  getRoomJoinInfo,
  joinRoom,
} from "../services/battleRoomService";
import PageSkeleton from "../components/layout/PageSkeleton";
import { isDesktopRuntime } from "../utils/desktopDownload";
import { isMobileDevice } from "../utils/device";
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
  return date.toLocaleString("en-IN", {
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
    return `Starts ${formatRoomDate(start, room.timezone)}`;
  }
  const formattedEnd = formatRoomDate(end, room.timezone);
  return formattedEnd ? `Ends ${formattedEnd}` : "Open now";
}

function formatRoomDate(value, timezone) {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const options = {
    dateStyle: "medium",
    timeStyle: "short",
  };
  if (timezone) options.timeZone = timezone;
  return date.toLocaleString("en-IN", options);
}

const proctoringMethods = [
  ["fullscreen", "Fullscreen"],
  ["tabSwitch", "Tab switching"],
  ["windowBlur", "Window focus"],
  ["copyPaste", "Copy and paste"],
  ["devTools", "Developer tools shortcuts"],
];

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
  const [currentTime, setCurrentTime] = useState(Date.now());
  const [selectedRoom, setSelectedRoom] = useState(null);
  const [joinRoomDetails, setJoinRoomDetails] = useState(null);
  const [joinRoomLoading, setJoinRoomLoading] = useState(false);
  const [joinKey, setJoinKey] = useState("");
  const [joinTeamName, setJoinTeamName] = useState("");
  const [joinTeamSize, setJoinTeamSize] = useState(1);
  const [joinMemberNames, setJoinMemberNames] = useState([""]);
  const [joinError, setJoinError] = useState("");
  const [joining, setJoining] = useState(false);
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
    const clock = window.setInterval(() => setCurrentTime(Date.now()), 5_000);
    return () => {
      window.clearInterval(interval);
      window.clearInterval(clock);
    };
  }, [load]);

  useEffect(() => {
    if (!selectedRoom) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === "Escape" && !joining) setSelectedRoom(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [joining, selectedRoom]);

  const visibleBattleRooms = useMemo(
    () =>
      battleRooms.filter((room) => {
        const end = room.endDate || room.endTime;
        const endMs = end ? new Date(end).getTime() : NaN;
        return (
          room.status !== "CLOSED" &&
          (!Number.isFinite(endMs) || endMs > currentTime)
        );
      }),
    [battleRooms, currentTime],
  );

  const toggleSave = (id) => {
    setSavedIds(toggleSavedChallenge(userKey, id, savedIds));
  };

  const openJoinModal = (room) => {
    setSelectedRoom(room);
    setJoinRoomDetails(null);
    setJoinKey("");
    setJoinTeamName("");
    setJoinTeamSize(1);
    setJoinMemberNames([""]);
    setJoinError("");
  };

  const closeJoinModal = () => {
    if (!joining) {
      setSelectedRoom(null);
      setJoinRoomDetails(null);
    }
  };

  const handleVerifyJoinKey = async (event) => {
    event.preventDefault();
    const roomCode = joinKey.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(roomCode)) {
      setJoinError("Enter the 6-character key shared by the organizer.");
      return;
    }
    setJoinRoomLoading(true);
    setJoinError("");
    try {
      const { room } = await getRoomJoinInfo(roomCode);
      if (
        String(room?.roomCode || "").toUpperCase() !==
        String(selectedRoom.roomCode || "").toUpperCase()
      ) {
        setJoinError("That key belongs to a different challenge.");
        return;
      }
      setJoinRoomDetails(room);
    } catch (loadError) {
      setJoinError(loadError.message || "Could not verify this challenge key.");
    } finally {
      setJoinRoomLoading(false);
    }
  };

  const handleJoinChallenge = async (event) => {
    event.preventDefault();
    if (isMobileDevice()) {
      setJoinError("Challenges can only be joined from a desktop or PC.");
      return;
    }
    if (!joinRoomDetails) {
      setJoinError("Challenge details are not ready yet.");
      return;
    }
    const isTeamRoom = (joinRoomDetails.teamCapacity || 1) > 1;
    const memberCount = isTeamRoom ? joinTeamSize : 1;
    if (
      (isTeamRoom && !joinTeamName.trim()) ||
      joinMemberNames.length !== memberCount ||
      joinMemberNames.some((name) => !name.trim())
    ) {
      setJoinError(
        isTeamRoom
          ? "Enter a team name and the name of every team member, including yourself."
          : "Enter your name to continue.",
      );
      return;
    }
    setJoining(true);
    setJoinError("");
    try {
      const roomCode = joinKey.trim().toUpperCase();
      await joinRoom(roomCode, {
        participantName: isTeamRoom
          ? joinTeamName.trim()
          : joinMemberNames[0].trim(),
        teamName: isTeamRoom ? joinTeamName.trim() : "",
        memberNames: isTeamRoom
          ? joinMemberNames.map((name) => name.trim())
          : [],
      });
      navigate(`/battle-room/${roomCode}/challenge`);
    } catch (joinError) {
      setJoinError(joinError.message || "Could not join this challenge.");
    } finally {
      setJoining(false);
    }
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

          {visibleBattleRooms.length > 0 && (
            <section className="challenges-battles">
              <h2>Organisation battles</h2>
              <div className="challenges-battle-grid">
                {visibleBattleRooms.map((room) => {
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
                          onClick={() => openJoinModal(room)}
                        >
                          Join now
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
            visibleBattleRooms.length === 0 &&
            orderedAssessments.length === 0 &&
            !battleRoomsError &&
            !error && (
              <p className="challenges-battles-empty">
                No challenges are available right now. Check back soon.
              </p>
            )}
        </>
      )}
      {selectedRoom && (
        <div
          className="challenge-join-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeJoinModal();
          }}
        >
          <section
            className="challenge-join-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="challenge-join-title"
          >
            <header className="challenge-join-header">
              <div>
                <p className="challenge-join-eyebrow">JOIN BATTLE</p>
                <h2 id="challenge-join-title">{selectedRoom.title}</h2>
              </div>
              <button
                type="button"
                className="challenge-join-close"
                aria-label="Close join dialog"
                onClick={closeJoinModal}
                disabled={joining}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </header>

            {joinRoomLoading ? (
              <p className="challenge-join-loading" role="status">
                Verifying challenge key…
              </p>
            ) : !joinRoomDetails ? (
              <form className="challenge-join-form" onSubmit={handleVerifyJoinKey}>
                <label>
                  Challenge key
                  <input
                    autoFocus
                    maxLength={6}
                    pattern="[A-Za-z0-9]{6}"
                    value={joinKey}
                    onChange={(event) => setJoinKey(event.target.value.toUpperCase())}
                    placeholder="Enter the 6-character key"
                    autoComplete="off"
                    required
                  />
                </label>
                <p className="challenge-join-once">
                  Each verified email can join this challenge once.
                </p>
                {joinError && (
                  <p className="challenge-join-error" role="alert">
                    {joinError}
                  </p>
                )}
                <button
                  type="submit"
                  className="challenge-join-submit"
                  disabled={joinRoomLoading}
                >
                  Continue
                  <ArrowRight size={15} aria-hidden="true" />
                </button>
              </form>
            ) : (
              <>
                <section className="challenge-join-proctoring">
                  <h3>Proctoring for this challenge</h3>
                  <ul>
                    {proctoringMethods.map(([key, label]) => {
                      const enabled = joinRoomDetails.proctoring?.[key] !== false;
                      return (
                        <li key={key} className={enabled ? "is-enabled" : "is-disabled"}>
                          <CheckCircle2 size={15} aria-hidden="true" />
                          <span>{label}</span>
                          {!enabled && <small>Off</small>}
                        </li>
                      );
                    })}
                  </ul>
                </section>
                <form className="challenge-join-form" onSubmit={handleJoinChallenge}>
                  <p className="challenge-join-once">
                    Your verified email can enter this challenge once.
                  </p>
                  {joinRoomDetails.teamCapacity > 1 && (
                    <>
                      <label>
                        Team name
                        <input
                          maxLength={60}
                          value={joinTeamName}
                          onChange={(event) => setJoinTeamName(event.target.value)}
                          placeholder="Your team name"
                          required
                        />
                      </label>
                      <label>
                        Team size
                        <select
                          value={joinTeamSize}
                          onChange={(event) => {
                            const size = Number(event.target.value);
                            setJoinTeamSize(size);
                            setJoinMemberNames((names) =>
                              Array.from(
                                { length: size },
                                (_, index) => names[index] || "",
                              ),
                            );
                          }}
                        >
                          {Array.from(
                            { length: joinRoomDetails.teamCapacity },
                            (_, index) => index + 1,
                          ).map((size) => (
                            <option key={size} value={size}>
                              {size} {size === 1 ? "member" : "members"}
                            </option>
                          ))}
                        </select>
                        <small>Maximum capacity: {joinRoomDetails.teamCapacity}</small>
                      </label>
                    </>
                  )}
                  {Array.from({
                    length: joinRoomDetails.teamCapacity > 1 ? joinTeamSize : 1,
                  }).map((_, index) => (
                    <label key={index}>
                      {joinRoomDetails.teamCapacity > 1
                        ? index === 0
                          ? "Team member 1 (you)"
                          : `Team member ${index + 1}`
                        : "Your name"}
                      <input
                        maxLength={60}
                        value={joinMemberNames[index] || ""}
                        onChange={(event) =>
                          setJoinMemberNames((names) =>
                            names.map((current, nameIndex) =>
                              nameIndex === index ? event.target.value : current,
                            ),
                          )
                        }
                        placeholder={
                          joinRoomDetails.teamCapacity > 1
                            ? `Enter member ${index + 1} name`
                            : "Enter your full name"
                        }
                        required
                      />
                    </label>
                  ))}
                  {joinError && (
                    <p className="challenge-join-error" role="alert">
                      {joinError}
                    </p>
                  )}
                  <button
                    type="submit"
                    className="challenge-join-submit"
                    disabled={joining || joinRoomLoading}
                  >
                    {joining ? "Joining…" : "Start challenge"}
                    <ArrowRight size={15} aria-hidden="true" />
                  </button>
                </form>
              </>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
