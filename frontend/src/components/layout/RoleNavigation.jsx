import { useState } from "react";
import {
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  UserRound,
  X,
} from "lucide-react";
import { NavLink, useNavigate } from "react-router-dom";
import { ROLE_NAVIGATION } from "../../routes/roleNavigation";
import { getAssessmentRole } from "../../routes/roleAccess";
import { useAuth } from "../../context/AuthContext";

const routePreloaders = {
  "/": () => import("../../pages/Home"),
  "/challenges": () => import("../../pages/Challenges"),
  "/organisation": () => import("../../pages/Organisation"),
  "/profile": () => import("../../pages/Profile"),
  "/admin": () => import("../../pages/GlobalChallengeAdmin"),
  "/admin/organisations": () => import("../../pages/AdminOrganisations"),
  "/admin/learning": () => import("../../pages/LearningCenter"),
};

function preloadRoute(path) {
  const preload = routePreloaders[path];
  if (preload) {
    void preload().catch((error) => {
      console.warn(`Could not preload ${path}:`, error);
    });
  }
}

export default function RoleNavigation({
  open = false,
  collapsed = false,
  onNavigate,
  onToggle,
  onToggleCollapsed,
}) {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const [signOutError, setSignOutError] = useState("");
  const role = user ? getAssessmentRole(user) : null;
  const links = (role ? ROLE_NAVIGATION[role] || ROLE_NAVIGATION.CANDIDATE : [])
    .filter((link) => link.path !== "/profile");

  if (!user) return null;

  const handleSignOut = async () => {
    setSignOutError("");
    try {
      await signOut();
      onNavigate?.();
      navigate("/login", { replace: true });
    } catch (error) {
      console.error("Could not sign out:", error);
      setSignOutError("Could not sign out. Please try again.");
    }
  };

  return (
    <aside
      id="role-navigation"
      className={`role-navigation${open ? " is-open" : ""}${collapsed ? " is-collapsed" : ""}`}
    >
      <div className="role-navigation-header">
        <p className="role-navigation-welcome">
          Welcome,{" "}
          {user?.organization && user.organization !== "Unspecified"
            ? user.organization
            : user.name || "there"}
        </p>
        <button
          type="button"
          className="role-navigation-collapse-toggle"
          aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}
          aria-controls="role-navigation"
          aria-expanded={!collapsed}
          title={collapsed ? "Expand navigation" : "Collapse navigation"}
          onClick={() => onToggleCollapsed?.(!collapsed)}
        >
          {collapsed ? (
            <PanelLeftOpen size={17} aria-hidden="true" />
          ) : (
            <PanelLeftClose size={17} aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          className="role-navigation-mobile-toggle"
          aria-label={open ? "Close navigation" : "Open navigation"}
          aria-controls="role-navigation"
          aria-expanded={open}
          onClick={() => onToggle?.(!open)}
        >
          {open ? (
            <X size={18} aria-hidden="true" />
          ) : (
            <Menu size={18} aria-hidden="true" />
          )}
        </button>
      </div>
      <p className="role-navigation-caption">Evaluation platform</p>
      <nav className="role-navigation-links" aria-label="Main navigation">
        {links.map(({ path, label, icon: Icon }) => (
          <NavLink
            key={path}
            to={path}
            end={path === "/" || path === "/admin"}
            onClick={onNavigate}
            onPointerEnter={() => preloadRoute(path)}
            onFocus={() => preloadRoute(path)}
            aria-label={label}
            title={collapsed ? label : undefined}
          >
            {Icon && <Icon size={16} aria-hidden="true" />}
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
      <div className="role-navigation-account">
        <NavLink
          to="/profile"
          onClick={onNavigate}
          onPointerEnter={() => preloadRoute("/profile")}
          onFocus={() => preloadRoute("/profile")}
          aria-label="Profile"
          title={collapsed ? "Profile" : undefined}
        >
          <UserRound size={16} aria-hidden="true" />
          <span>Profile</span>
        </NavLink>
        <button
          type="button"
          onClick={handleSignOut}
          aria-label="Sign out"
          title={collapsed ? "Sign out" : undefined}
        >
          <LogOut size={16} aria-hidden="true" />
          <span>Sign out</span>
        </button>
        {signOutError && <p role="alert">{signOutError}</p>}
      </div>
    </aside>
  );
}
