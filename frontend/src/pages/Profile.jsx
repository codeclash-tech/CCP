import { useEffect, useMemo, useState } from "react";
import { useAuth } from "../context/AuthContext";
import UserAvatar from "../components/user/UserAvatar";
import { updateProfile } from "../services/authService";
import api from "../services/api";
import {
  Check,
  Loader2,
  Pencil,
  X,
  ShieldCheck,
  Mail,
  Building2,
  CalendarDays,
  Sparkles,
  BadgeCheck,
  AtSign,
  Users,
} from "lucide-react";

function initialsOf(name) {
  return String(name || "")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || "")
    .join("");
}

function formatJoined(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default function Profile() {
  const { user, updateUser } = useAuth();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [name, setName] = useState(user?.name || "");
  const [organization, setOrganization] = useState(user?.organization || "");
  const [organizationProfile, setOrganizationProfile] = useState(null);

  const verified = Boolean(user?.isVerified);
  const isOrganizationUser =
    user?.creatorType === "ORGANIZATION" && user?.role !== "ADMIN";
  const displayOrganization =
    organizationProfile?.name ||
    (user?.organization && user.organization !== "Unspecified"
      ? user.organization
      : "");
  const roleLabel =
    user?.role === "ADMIN"
      ? "Super Admin"
      : isOrganizationUser
        ? "Organization Admin"
        : "Participant";
  const initials = useMemo(() => initialsOf(user?.name), [user?.name]);

  useEffect(() => {
    setName(user?.name || "");
    setOrganization(user?.organization || "");
  }, [user?.name, user?.organization]);

  useEffect(() => {
    if (!isOrganizationUser) {
      setOrganizationProfile(null);
      return;
    }
    api
      .get("/weekly-assessments/organization/profile")
      .then(({ data }) => {
        setOrganizationProfile(data.organization || null);
        if (data.organization?.name) setOrganization(data.organization.name);
      })
      .catch((loadError) => {
        if (loadError.response?.status === 404) {
          setOrganizationProfile(null);
          return;
        }
        setError(loadError.message || "Could not load your profile.");
      });
  }, [isOrganizationUser]);

  const cancelEditing = () => {
    setName(user?.name || "");
    setOrganization(user?.organization || "");
    setError("");
    setSuccess("");
    setEditing(false);
  };

  const handleSave = async (event) => {
    event.preventDefault();
    setError("");
    setSuccess("");

    const trimmedName = name.trim();
    const trimmedOrganization = organization.trim();
    if (!trimmedName || trimmedName.length > 100) {
      setError("Enter a name between 1 and 100 characters.");
      return;
    }
    if (isOrganizationUser && !trimmedOrganization) {
      setError("Enter your organization name.");
      return;
    }
    if (trimmedOrganization.length > 120) {
      setError("Organization must be 120 characters or fewer.");
      return;
    }

    setSaving(true);
    try {
      if (isOrganizationUser) {
        const { data } = await api.request({
          method: organizationProfile ? "put" : "post",
          url: "/weekly-assessments/organization/profile",
          data: { name: trimmedOrganization },
        });
        setOrganizationProfile(data.organization);
      }
      const updatedUser = await updateProfile({
        name: trimmedName,
        organization: trimmedOrganization,
      });
      updateUser(updatedUser);
      setSuccess("Your profile has been updated.");
      setEditing(false);
    } catch (saveError) {
      setError(saveError.message || "Failed to update your profile.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="profile-page">
      <style>{`
        .profile-page {
          width: 100%;
          min-height: calc(100vh - 64px);
          padding: 28px var(--page-gutter, 24px) 56px;
          display: flex;
          justify-content: center;
          color: var(--text-primary);
          box-sizing: border-box;
          font-family: var(--font-ui);
        }

        .profile-shell {
          width: min(100%, 860px);
          display: grid;
          gap: 20px;
        }

        /* Hero banner */
        .profile-hero {
          position: relative;
          overflow: hidden;
          border: 1px solid rgba(56, 189, 248, 0.28);
          border-radius: 22px;
          background:
            radial-gradient(120% 140% at 100% 0%, rgba(56, 189, 248, 0.22), transparent 55%),
            radial-gradient(90% 120% at 0% 100%, rgba(168, 85, 247, 0.18), transparent 60%),
            linear-gradient(160deg, rgba(15, 30, 58, 0.75), var(--bg-elevated));
          box-shadow: 0 22px 48px rgba(0, 0, 0, 0.38);
        }

        .profile-hero::before {
          content: "";
          position: absolute;
          inset: 0 0 auto 0;
          height: 2px;
          background: linear-gradient(90deg, transparent, #38bdf8, #a855f7, transparent);
          opacity: 0.85;
        }

        .profile-hero-inner {
          position: relative;
          display: flex;
          align-items: center;
          gap: 22px;
          padding: 30px 30px 26px;
          flex-wrap: wrap;
        }

        .profile-avatar-wrap {
          position: relative;
          flex: 0 0 auto;
          display: grid;
          place-items: center;
          width: 92px;
          height: 92px;
          border-radius: 50%;
          background: linear-gradient(140deg, rgba(56, 189, 248, 0.25), rgba(168, 85, 247, 0.22));
          border: 1px solid rgba(56, 189, 248, 0.45);
          box-shadow: 0 10px 26px rgba(0, 0, 0, 0.35), inset 0 0 0 4px rgba(10, 16, 30, 0.5);
        }

        .profile-avatar-wrap .profile-avatar {
          display: grid;
          place-items: center;
        }

        .profile-avatar-fallback {
          font-size: 30px;
          font-weight: 800;
          letter-spacing: 0.02em;
          color: #e2f2ff;
          text-shadow: 0 2px 10px rgba(0, 0, 0, 0.4);
        }

        .profile-verified-badge {
          position: absolute;
          right: -2px;
          bottom: -2px;
          display: grid;
          place-items: center;
          width: 30px;
          height: 30px;
          border-radius: 50%;
          background: var(--bg-main);
          border: 2px solid var(--color-success);
          color: var(--color-success);
        }

        .profile-identity {
          flex: 1 1 260px;
          min-width: 0;
        }

        .profile-name {
          margin: 0;
          font-size: 26px;
          line-height: 1.2;
          font-weight: 800;
          letter-spacing: -0.02em;
          overflow-wrap: anywhere;
        }

        .profile-email {
          margin: 6px 0 0;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          color: var(--text-muted);
          font-size: 13px;
          overflow-wrap: anywhere;
        }

        .profile-chips {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          margin-top: 12px;
        }

        .profile-chip {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 5px 12px;
          border-radius: 999px;
          font-size: 11.5px;
          font-weight: 700;
          letter-spacing: 0.02em;
          border: 1px solid rgba(56, 189, 248, 0.32);
          background: rgba(56, 189, 248, 0.1);
          color: #cfe9ff;
        }

        .profile-chip-verified {
          border-color: rgba(34, 197, 94, 0.35);
          background: rgba(34, 197, 94, 0.1);
          color: var(--color-success);
        }

        .profile-chip-role {
          border-color: rgba(168, 85, 247, 0.35);
          background: rgba(168, 85, 247, 0.12);
          color: #e4d0ff;
        }

        .profile-hero-actions {
          flex: 0 0 auto;
          display: flex;
          gap: 9px;
        }

        /* Content card */
        .profile-card {
          border: 1px solid var(--border-color);
          border-radius: 18px;
          background: var(--bg-elevated);
          box-shadow: 0 12px 30px rgba(0, 0, 0, 0.22);
          overflow: hidden;
        }

        .profile-card-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 18px 24px;
          border-bottom: 1px solid var(--border-color);
        }

        .profile-card-title {
          display: inline-flex;
          align-items: center;
          gap: 9px;
          margin: 0;
          font-size: 15px;
          font-weight: 700;
        }

        .profile-card-title svg {
          color: var(--accent-blue-bright, #38bdf8);
        }

        .profile-card-body {
          padding: 22px 24px 26px;
        }

        .profile-details {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 14px;
          margin: 0;
        }

        .profile-detail {
          min-width: 0;
          padding: 16px;
          border: 1px solid var(--border-color);
          border-radius: 14px;
          background: linear-gradient(180deg, rgba(255, 255, 255, 0.03), rgba(255, 255, 255, 0.01));
          transition: border-color 0.2s ease, transform 0.2s ease;
        }

        .profile-detail:hover {
          border-color: rgba(56, 189, 248, 0.4);
          transform: translateY(-2px);
        }

        .profile-detail-icon {
          display: grid;
          place-items: center;
          width: 34px;
          height: 34px;
          margin-bottom: 12px;
          border-radius: 10px;
          background: rgba(56, 189, 248, 0.12);
          color: var(--accent-blue-bright, #38bdf8);
        }

        .profile-detail dt {
          margin: 0 0 6px;
          color: var(--text-muted);
          font-size: 10.5px;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.08em;
        }

        .profile-detail dd {
          margin: 0;
          color: var(--text-primary);
          font-size: 13.5px;
          line-height: 1.45;
          font-weight: 600;
          overflow-wrap: anywhere;
        }

        .profile-edit-form {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 16px;
          margin-top: 22px;
          padding-top: 22px;
          border-top: 1px solid var(--border-color);
        }

        .profile-edit-field {
          display: grid;
          gap: 8px;
          color: var(--text-secondary);
          font-size: 11px;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.06em;
        }

        .profile-edit-field input {
          width: 100%;
          min-height: 44px;
          padding: 10px 13px;
          border: 1px solid var(--border-color);
          border-radius: 10px;
          background: var(--bg-main);
          color: var(--text-primary);
          font: 14px var(--font-ui);
          text-transform: none;
          letter-spacing: normal;
          transition: border-color 0.15s ease, box-shadow 0.15s ease;
        }

        .profile-edit-field input:focus {
          outline: none;
          border-color: var(--accent-blue-bright, #38bdf8);
          box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.18);
        }

        .profile-edit-actions {
          display: flex;
          justify-content: flex-end;
          gap: 10px;
          margin-top: 20px;
        }

        .profile-edit-actions-left {
          justify-content: flex-start;
        }

        .profile-feedback {
          margin: 16px 0 0;
          padding: 10px 14px;
          border-radius: 10px;
          font-size: 13px;
          font-weight: 500;
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .profile-feedback.error {
          color: var(--color-danger);
          background: rgba(218, 54, 51, 0.1);
          border: 1px solid rgba(218, 54, 51, 0.3);
        }

        .profile-feedback.success {
          color: var(--color-success);
          background: rgba(34, 197, 94, 0.1);
          border: 1px solid rgba(34, 197, 94, 0.3);
        }

        .profile-footer {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 14px;
          margin-top: 24px;
          padding-top: 18px;
          border-top: 1px solid var(--border-color);
          flex-wrap: wrap;
        }

        .profile-footer-text {
          margin: 0;
          color: var(--text-muted);
          font-size: 12px;
          line-height: 1.55;
          max-width: 440px;
        }

        .profile-footer-mark {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          color: var(--text-muted);
          font-size: 11px;
          font-weight: 700;
          letter-spacing: 0.1em;
          opacity: 0.85;
        }

        .profile-saving-icon {
          animation: profile-spin 1s linear infinite;
        }

        @keyframes profile-spin {
          to { transform: rotate(360deg); }
        }

        @media (max-width: 760px) {
          .profile-hero-inner {
            padding: 24px 20px 22px;
            gap: 18px;
          }
          .profile-card-head,
          .profile-card-body {
            padding-left: 18px;
            padding-right: 18px;
          }
          .profile-details {
            grid-template-columns: 1fr;
          }
          .profile-edit-form {
            grid-template-columns: 1fr;
          }
          .profile-hero-actions {
            width: 100%;
          }
          .profile-hero-actions .btn-secondary {
            flex: 1;
            justify-content: center;
          }
        }

        @media (max-width: 420px) {
          .profile-name {
            font-size: 21px;
          }
          .profile-avatar-wrap {
            width: 76px;
            height: 76px;
          }
        }
      `}</style>

      <div className="profile-shell">
        <section className="profile-hero">
          <div className="profile-hero-inner">
            <div className="profile-avatar-wrap">
              {user?.name ? (
                <div className="profile-avatar">
                  <UserAvatar name={user?.name} size={84} />
                </div>
              ) : (
                <span className="profile-avatar-fallback">
                  {initials || "?"}
                </span>
              )}
              {verified && (
                <span className="profile-verified-badge" aria-label="Verified">
                  <BadgeCheck size={17} />
                </span>
              )}
            </div>

            <div className="profile-identity">
              <h1 className="profile-name">{user?.name || "Your profile"}</h1>
              <p className="profile-email">
                <AtSign size={14} aria-hidden="true" />
                {user?.email || "No email available"}
              </p>
              <div className="profile-chips">
                <span className="profile-chip profile-chip-role">
                  <Sparkles size={12} aria-hidden="true" />
                  {roleLabel}
                </span>
                <span
                  className={`profile-chip${verified ? " profile-chip-verified" : ""}`}
                >
                  <ShieldCheck size={12} aria-hidden="true" />
                  {verified ? "Verified account" : "Unverified account"}
                </span>
                {displayOrganization && (
                  <span className="profile-chip">
                    <Building2 size={12} aria-hidden="true" />
                    {displayOrganization}
                  </span>
                )}
              </div>
            </div>

            <div className="profile-hero-actions">
              {!editing && (
                <button
                  className="btn-primary"
                  type="button"
                  onClick={() => {
                    setError("");
                    setSuccess("");
                    setEditing(true);
                  }}
                >
                  <Pencil size={14} />
                  Edit profile
                </button>
              )}
            </div>
          </div>
        </section>

        <section className="profile-card">
          <div className="profile-card-head">
            <h2 className="profile-card-title">
              <Users size={16} aria-hidden="true" />
              Account details
            </h2>
            {success && !editing && (
              <span
                className="profile-feedback success"
                style={{ margin: 0, padding: "6px 12px" }}
                role="status"
              >
                <Check size={14} /> {success}
              </span>
            )}
          </div>

          <div className="profile-card-body">
            <dl className="profile-details">
              <div className="profile-detail">
                <span className="profile-detail-icon">
                  <Mail size={16} aria-hidden="true" />
                </span>
                <dt>Email</dt>
                <dd>{user?.email || "—"}</dd>
              </div>

              <div className="profile-detail">
                <span className="profile-detail-icon">
                  <Building2 size={16} aria-hidden="true" />
                </span>
                <dt>Organization</dt>
                <dd>{displayOrganization || "Not set"}</dd>
              </div>

              <div className="profile-detail">
                <span className="profile-detail-icon">
                  <CalendarDays size={16} aria-hidden="true" />
                </span>
                <dt>Member since</dt>
                <dd>{formatJoined(user?.createdAt)}</dd>
              </div>
            </dl>

            {editing ? (
              <form className="profile-edit-form" onSubmit={handleSave}>
                <label className="profile-edit-field">
                  Full name
                  <input
                    autoComplete="name"
                    maxLength={100}
                    required
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                </label>
                <label className="profile-edit-field">
                  Organization (optional)
                  <input
                    autoComplete="organization"
                    maxLength={120}
                    value={organization}
                    onChange={(event) => setOrganization(event.target.value)}
                  />
                </label>

                {error && (
                  <p
                    className="profile-feedback error"
                    role="alert"
                    style={{ gridColumn: "1 / -1" }}
                  >
                    {error}
                  </p>
                )}

                <div
                  className="profile-edit-actions"
                  style={{ gridColumn: "1 / -1" }}
                >
                  <button
                    className="btn-secondary"
                    type="button"
                    onClick={cancelEditing}
                    disabled={saving}
                  >
                    <X size={14} />
                    Cancel
                  </button>
                  <button
                    className="btn-primary"
                    type="submit"
                    disabled={saving}
                  >
                    {saving ? (
                      <Loader2 size={14} className="profile-saving-icon" />
                    ) : (
                      <Check size={14} />
                    )}
                    {saving ? "Saving..." : "Save changes"}
                  </button>
                </div>
              </form>
            ) : (
              <>
                {error && (
                  <p className="profile-feedback error" role="alert">
                    {error}
                  </p>
                )}
                <div className="profile-footer">
                  <p className="profile-footer-text">
                    Your account information is displayed here based on your
                    current account details.
                  </p>
                  <span className="profile-footer-mark">
                    <ShieldCheck size={13} /> COGNICLASH ACCOUNT
                  </span>
                </div>
              </>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
