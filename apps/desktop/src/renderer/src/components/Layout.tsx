import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import type { CreateProjectInput, FocusSnapshot, ProjectColor } from "../api/types";
import {
  queryKeys,
  useFocusState,
  useInitiatives,
  useMeta,
  useMyDay,
  useNoticeBanner,
  useProjects,
  useRules,
  useShutdownDueSignal,
  useShutdownState,
} from "../api/queries";
import { formatErrorMessage, pluralize } from "../utils/date";
import { dotProps, suggestEntitySlug } from "../utils/ui";
import { AboutDialog } from "./AboutDialog";
import { BrandMark } from "./BrandMark";
import { ColorPicker } from "./ColorPicker";
import { FocusTimer } from "./FocusTimer";
import { NavIcon } from "./NavIcon";
import { QuickAddBar } from "./QuickAddBar";
import { ShutdownDialog } from "./ShutdownDialog";
import { ThemeSwitcher } from "./ThemeSwitcher";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";

export interface LayoutProps {
  onOpenAbout?: () => void;
}

export interface LayoutOutletContext {
  openShutdown: () => void;
  reopenWorkday: () => Promise<void>;
}

const NAV_SHORTCUTS: Record<string, string> = {
  "1": "/",
  "2": "/timeline",
  "3": "/initiatives",
  "4": "/recurring",
  "5": "/people",
};

function focusQuickAddInput(): boolean {
  const el = document.getElementById("quick-add-input") ?? document.getElementById("qa");
  if (el instanceof HTMLInputElement) {
    el.focus();
    return true;
  }
  return false;
}

/** Main desktop shell: 232px sidebar with Pomodoro timer (bottom tabs below 760px), banners, and outlet. */
export function Layout({ onOpenAbout }: LayoutProps = {}) {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const metaQuery = useMeta();
  const meta = metaQuery.data;
  const hasFolder = Boolean(meta?.dataPath);
  const readOnly = Boolean(meta?.readOnly);

  const focusQuery = useFocusState({ enabled: hasFolder });
  const shutdownQuery = useShutdownState(undefined, { enabled: hasFolder });
  const shutdownDueSignal = useShutdownDueSignal();
  const noticeBannerQuery = useNoticeBanner();
  const myDayQuery = useMyDay(undefined, { enabled: hasFolder });
  const projectsQuery = useProjects({ enabled: hasFolder });
  const initiativesQuery = useInitiatives({ enabled: hasFolder });
  const rulesQuery = useRules({ enabled: hasFolder });

  const [shutdownOpen, setShutdownOpen] = useState(false);
  const [localAboutOpen, setLocalAboutOpen] = useState(false);
  const lastShutdownSeqRef = useRef<number>(shutdownDueSignal.data?.seq ?? 0);
  const [showNewProject, setShowNewProject] = useState(false);
  const prevDataPathRef = useRef<string | undefined>(meta?.dataPath);

  const handleOpenAbout = useCallback(() => {
    if (onOpenAbout) {
      onOpenAbout();
    } else {
      setLocalAboutOpen(true);
    }
  }, [onOpenAbout]);

  useEffect(() => {
    const nextPath = meta?.dataPath;
    if (prevDataPathRef.current && nextPath && prevDataPathRef.current !== nextPath) {
      setShutdownOpen(false);
      setShowNewProject(false);
      if (
        location.pathname.startsWith("/tasks/") ||
        location.pathname.startsWith("/projects/")
      ) {
        navigate("/", { replace: true });
      }
    }
    prevDataPathRef.current = nextPath;
  }, [meta?.dataPath, location.pathname, navigate]);

  useEffect(() => {
    const seq = shutdownDueSignal.data?.seq ?? 0;
    if (seq > lastShutdownSeqRef.current) {
      lastShutdownSeqRef.current = seq;
      setShutdownOpen(true);
    }
  }, [shutdownDueSignal.data?.seq]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === "e") {
        e.preventDefault();
        setShutdownOpen(true);
        return;
      }

      if (mod && !e.shiftKey && !e.altKey) {
        const targetRoute = NAV_SHORTCUTS[e.key];
        if (targetRoute) {
          e.preventDefault();
          navigate(targetRoute);
          return;
        }
        if (e.key.toLowerCase() === "n") {
          e.preventDefault();
          focusQuickAddInput();
          return;
        }
      }

      if (e.key === "Escape" && !e.defaultPrevented) {
        if (showNewProject) {
          e.preventDefault();
          setShowNewProject(false);
          return;
        }
        if (shutdownOpen || document.querySelector('[role="dialog"][aria-modal="true"]')) {
          return;
        }
        const active = document.activeElement;
        if (
          active instanceof HTMLInputElement ||
          active instanceof HTMLTextAreaElement ||
          active instanceof HTMLSelectElement
        ) {
          active.blur();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [location.pathname, navigate, showNewProject, shutdownOpen]);

  const handleReopenWorkday = useCallback(async () => {
    if (readOnly) return;
    const next = await window.intheloop.shutdown.reopen();
    queryClient.setQueryData(queryKeys.shutdownState(), next);
    void queryClient.invalidateQueries({ queryKey: queryKeys.shutdownRoot });
    void queryClient.invalidateQueries({ queryKey: queryKeys.dayStateRoot });
  }, [queryClient, readOnly]);

  const outletContext = useMemo<LayoutOutletContext>(
    () => ({
      openShutdown: () => setShutdownOpen(true),
      reopenWorkday: handleReopenWorkday,
    }),
    [handleReopenWorkday],
  );

  const [projName, setProjName] = useState("");
  const [projSlug, setProjSlug] = useState("");
  const [projSlugEdited, setProjSlugEdited] = useState(false);
  const [projColor, setProjColor] = useState<ProjectColor>("blue");
  const [projInitiative, setProjInitiative] = useState("");
  const [projError, setProjError] = useState<string | null>(null);

  const allProjects = projectsQuery.data ?? [];
  const activeProjects = allProjects
    .filter((entry) => !entry.data.archived)
    .sort((a, b) =>
      a.data.name.localeCompare(b.data.name, undefined, { sensitivity: "base", numeric: true }),
    );
  const existingProjectSlugs = useMemo(
    () => allProjects.map((entry) => entry.data.slug),
    [allProjects],
  );
  const activeInitiatives = useMemo(
    () => (initiativesQuery.data ?? []).map((e) => e.data).filter((i) => !i.archived),
    [initiativesQuery.data],
  );

  const createProjectMutation = useMutation({
    mutationFn: (input: CreateProjectInput) => window.intheloop.projects.create(input),
    onSuccess: (created) => {
      setProjError(null);
      setShowNewProject(false);
      setProjName("");
      setProjSlug("");
      setProjSlugEdited(false);
      setProjColor("blue");
      setProjInitiative("");
      void queryClient.invalidateQueries({ queryKey: queryKeys.projects });
      void queryClient.invalidateQueries({ queryKey: queryKeys.viewsRoot });
      navigate(`/projects/${created.data.slug}`);
    },
    onError: (err) => setProjError(formatErrorMessage(err)),
  });

  const openNewProject = () => {
    setProjError(null);
    setProjName("");
    setProjSlug("");
    setProjSlugEdited(false);
    setProjColor("blue");
    setProjInitiative("");
    setShowNewProject(true);
  };

  const handleNewProjectSubmit = (e: FormEvent) => {
    e.preventDefault();
    const name = projName.trim();
    const slug = projSlug.trim();
    if (!name || !slug || readOnly || createProjectMutation.isPending) return;
    createProjectMutation.mutate({
      slug,
      name,
      color: projColor,
      ...(projInitiative ? { initiative: projInitiative } : {}),
    });
  };

  const triageCount = myDayQuery.data?.summary.triage ?? 0;
  const activeRuleCount = rulesQuery.data
    ? rulesQuery.data.filter((entry) => !entry.data.paused).length
    : undefined;

  const navClass = ({ isActive }: { isActive: boolean }) => (isActive ? "on" : undefined);

  return (
    <div className="app">
      <nav className="side" aria-label="Main">
        <div className="brand">
          <BrandMark />
          InTheLoop
        </div>

        <WorkspaceSwitcher />

        <div className="nav">
          <NavLink to="/" end className={navClass}>
            <span className="nav-label">
              <NavIcon name="myDay" className="nav-icon" />
              <span>My Day</span>
            </span>
            {triageCount > 0 && <small className="nav-badge-triage">{triageCount}</small>}
          </NavLink>
          <NavLink to="/timeline" className={navClass}>
            <span className="nav-label">
              <NavIcon name="timeline" className="nav-icon" />
              <span>Timeline</span>
            </span>
          </NavLink>
          <NavLink to="/initiatives" className={navClass}>
            <span className="nav-label">
              <NavIcon name="initiatives" className="nav-icon" />
              <span>Initiatives</span>
            </span>
          </NavLink>
          <NavLink to="/recurring" className={navClass}>
            <span className="nav-label">
              <NavIcon name="recurring" className="nav-icon" />
              <span>Recurring</span>
            </span>
            {activeRuleCount !== undefined && activeRuleCount > 0 && (
              <small>{activeRuleCount}</small>
            )}
          </NavLink>
          <NavLink to="/people" className={navClass}>
            <span className="nav-label">
              <NavIcon name="people" className="nav-icon" />
              <span>People</span>
            </span>
          </NavLink>
        </div>

        <div className="nav nav-projects">
          <div className="nav-head-row">
            <span className="navh">Projects</span>
            <button
              type="button"
              className="nav-add-btn"
              aria-label="New project"
              disabled={readOnly}
              onClick={openNewProject}
            >
              +
            </button>
          </div>
          {activeProjects.map(({ data: project }) => (
            <NavLink key={project.slug} to={`/projects/${project.slug}`} className={navClass}>
              <span className="nav-label">
                <span {...dotProps(project.color)} aria-hidden="true" />
                <span>{project.name}</span>
              </span>
            </NavLink>
          ))}
        </div>

        <div className="nav nav-bottom">
          <FocusTimer
            focus={focusQuery.data}
            readOnly={readOnly}
            variant="sidebar"
            onFocusChange={(snapshot: FocusSnapshot) => {
              queryClient.setQueryData(queryKeys.focusState, snapshot);
            }}
          />
          <div className="nav-bottom-row">
            <NavLink to="/settings" className={navClass}>
              <span className="nav-label">
                <NavIcon name="settings" className="nav-icon" />
                <span>Settings</span>
              </span>
            </NavLink>
            <button
              type="button"
              className="theme-trigger"
              aria-label="About InTheLoop"
              title="About InTheLoop"
              data-testid="sidebar-about-btn"
              onClick={handleOpenAbout}
            >
              <NavIcon name="info" className="nav-icon" />
            </button>
            <ThemeSwitcher />
          </div>
        </div>
      </nav>

      <div className="col">
        {(Boolean(noticeBannerQuery.data) ||
          meta?.readOnly ||
          (meta && (meta.problemCount > 0 || meta.blockedCount > 0)) ||
          (shutdownQuery.data?.isLateBannerDue &&
            !shutdownOpen &&
            !shutdownQuery.data.dayState.shutdown.completedAt)) && (
          <div className="banners" role="region" aria-label="Notifications">
            {noticeBannerQuery.data && (
              <div className="tg-notice warn banner" role="status">
                {noticeBannerQuery.data}
              </div>
            )}

            {shutdownQuery.data?.isLateBannerDue &&
              !shutdownOpen &&
              !shutdownQuery.data.dayState.shutdown.completedAt && (
                <div className="warn banner late-shutdown-banner" role="status">
                  <span>Your workday is past its scheduled end.</span>
                  <button
                    type="button"
                    className="btn sm pri-b"
                    onClick={() => setShutdownOpen(true)}
                  >
                    Start the shutdown ritual
                  </button>
                </div>
              )}

            {meta?.readOnly && (
              <div className="warn banner" role="status">
                <span>
                  This data folder uses a newer schema version and is open read-only. Changes cannot
                  be saved.
                </span>
              </div>
            )}

            {meta && (meta.problemCount > 0 || meta.blockedCount > 0) && (
              <div className="err banner" role="status">
                <span>
                  {meta.problemCount > 0 &&
                    `${meta.problemCount} ${pluralize(meta.problemCount, "file problem")}`}
                  {meta.problemCount > 0 && meta.blockedCount > 0 && " · "}
                  {meta.blockedCount > 0 &&
                    `${meta.blockedCount} ${pluralize(meta.blockedCount, "blocked operation")}`}
                </span>
                <Link to="/problems" className="banner-link">
                  View problems
                </Link>
              </div>
            )}
          </div>
        )}

        <Outlet key={meta?.dataPath ?? "none"} context={outletContext} />

        <div className="qa-dock" role="region" aria-label="Quick add task">
          <QuickAddBar key={meta?.dataPath ?? "none"} disabled={readOnly} />
        </div>
      </div>

      <ShutdownDialog open={shutdownOpen} onClose={() => setShutdownOpen(false)} />

      {!onOpenAbout && (
        <AboutDialog
          open={localAboutOpen}
          schemaVersion={meta?.config?.schemaVersion}
          onClose={() => setLocalAboutOpen(false)}
        />
      )}

      {showNewProject && (
        <div className="modal-backdrop">
          <div
            className="modal-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-project-heading"
          >
            <h2 id="new-project-heading">New project</h2>
            <form className="panel-form" onSubmit={handleNewProjectSubmit}>
              <div className="field">
                <label htmlFor="new-project-name">Name</label>
                <input
                  id="new-project-name"
                  type="text"
                  className="input"
                  placeholder="Website relaunch"
                  value={projName}
                  disabled={readOnly || createProjectMutation.isPending}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setProjName(nextName);
                    if (!projSlugEdited) {
                      setProjSlug(suggestEntitySlug(nextName, existingProjectSlugs));
                    }
                  }}
                />
              </div>

              <div className="field">
                <label htmlFor="new-project-slug">Slug</label>
                <input
                  id="new-project-slug"
                  type="text"
                  className="input mono"
                  placeholder="website-relaunch"
                  value={projSlug}
                  disabled={readOnly || createProjectMutation.isPending}
                  onChange={(e) => {
                    setProjSlugEdited(true);
                    setProjSlug(e.target.value);
                  }}
                />
              </div>

              <div className="panel-grid">
                <div className="field">
                  <label htmlFor="new-project-color">Color</label>
                  <ColorPicker
                    id="new-project-color"
                    value={projColor}
                    disabled={readOnly || createProjectMutation.isPending}
                    onChange={(next) => setProjColor((next || "blue") as ProjectColor)}
                  />
                </div>

                <div className="field">
                  <label htmlFor="new-project-initiative">Initiative</label>
                  <select
                    id="new-project-initiative"
                    className="input"
                    value={projInitiative}
                    disabled={readOnly || createProjectMutation.isPending}
                    onChange={(e) => setProjInitiative(e.target.value)}
                  >
                    <option value="">None</option>
                    {activeInitiatives.map((init) => (
                      <option key={init.slug} value={init.slug}>
                        {init.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {projError && (
                <div className="err" role="alert">
                  {projError}
                </div>
              )}

              <div className="panel-actions">
                <button
                  type="submit"
                  className="btn pri-b"
                  disabled={
                    readOnly ||
                    createProjectMutation.isPending ||
                    !projName.trim() ||
                    !projSlug.trim()
                  }
                >
                  Create project
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={createProjectMutation.isPending}
                  onClick={() => setShowNewProject(false)}
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <nav className="bottom-nav" aria-label="Mobile navigation">
        <NavLink to="/" end className={navClass}>
          <NavIcon name="myDay" size={20} />
          <span>My Day</span>
        </NavLink>
        <NavLink to="/timeline" className={navClass}>
          <NavIcon name="timeline" size={20} />
          <span>Timeline</span>
        </NavLink>
        <NavLink to="/initiatives" className={navClass}>
          <NavIcon name="initiatives" size={20} />
          <span>Initiatives</span>
        </NavLink>
      </nav>
    </div>
  );
}
