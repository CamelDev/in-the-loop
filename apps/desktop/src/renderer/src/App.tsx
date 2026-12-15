import { useCallback, useEffect, useRef, useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  HashRouter,
  Navigate,
  Route,
  Routes,
  matchPath,
  useLocation,
  useNavigate,
  type Location,
} from "react-router-dom";
import { useAboutSignal, useMeta, useTheme } from "./api/queries";
import { queryClient } from "./api/queryClient";
import { useAppEvents } from "./api/useAppEvents";
import { AboutDialog } from "./components/AboutDialog";
import { CloseAppDialog } from "./components/CloseAppDialog";
import { Layout } from "./components/Layout";
import { NavigationHistoryProvider } from "./components/NavigationHistory";
import { DayLogScreen } from "./screens/DayLogScreen";
import { InitiativesScreen } from "./screens/InitiativesScreen";
import { MyDayScreen } from "./screens/MyDayScreen";
import { PeopleScreen } from "./screens/PeopleScreen";
import { ProblemsScreen } from "./screens/ProblemsScreen";
import { ProjectScreen } from "./screens/ProjectScreen";
import { RecurringScreen } from "./screens/RecurringScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import { TaskDetailModal, TaskDetailScreen } from "./screens/TaskDetailScreen";
import { TimelineScreen } from "./screens/TimelineScreen";
import { WelcomeScreen } from "./screens/WelcomeScreen";

export function AppRoutes() {
  useAppEvents();
  const location = useLocation();
  const navigate = useNavigate();
  const metaQuery = useMeta();
  const themeQuery = useTheme();
  const aboutSignal = useAboutSignal();
  const [aboutOpen, setAboutOpen] = useState(false);
  const lastAboutSeqRef = useRef<number>(aboutSignal.data?.seq ?? 0);
  const backgroundLocationRef = useRef<Location | null>(null);

  const taskMatch = matchPath("/tasks/:id", location.pathname);
  if (!taskMatch && location.pathname !== "/welcome") {
    backgroundLocationRef.current = location;
  }
  const modalTaskId =
    taskMatch?.params.id && backgroundLocationRef.current ? taskMatch.params.id : null;
  const routesLocation =
    modalTaskId && backgroundLocationRef.current ? backgroundLocationRef.current : location;

  const handleCloseTaskModal = useCallback(() => {
    navigate(-1);
  }, [navigate]);

  useEffect(() => {
    const state = themeQuery.data;
    if (!state) return;
    document.documentElement.dataset.theme = state.resolved;
    document.documentElement.dataset.themeMode = state.mode;

    if (state.mode === "auto" && !window.intheloop?.theme && typeof window.matchMedia === "function") {
      const mql = window.matchMedia("(prefers-color-scheme: dark)");
      const onChange = () => {
        document.documentElement.dataset.theme = mql.matches ? "night" : "day";
      };
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    }
    return undefined;
  }, [themeQuery.data]);

  useEffect(() => {
    const seq = aboutSignal.data?.seq ?? 0;
    if (seq > lastAboutSeqRef.current) {
      lastAboutSeqRef.current = seq;
      setAboutOpen(true);
    }
  }, [aboutSignal.data?.seq]);

  const aboutDialog = (
    <>
      <AboutDialog
        open={aboutOpen}
        info={aboutSignal.data?.info ?? null}
        schemaVersion={metaQuery.data?.config?.schemaVersion}
        onClose={() => setAboutOpen(false)}
      />
      <CloseAppDialog />
    </>
  );

  if (metaQuery.isPending) {
    return (
      <>
        <main className="welcome-page">
          <p className="muted">Loading InTheLoop…</p>
        </main>
        {aboutDialog}
      </>
    );
  }

  const hasFolder = Boolean(metaQuery.data?.dataPath) && !metaQuery.isError;

  if (!hasFolder) {
    return (
      <>
        <Routes>
          <Route path="/welcome" element={<WelcomeScreen />} />
          <Route path="*" element={<Navigate to="/welcome" replace />} />
        </Routes>
        {aboutDialog}
      </>
    );
  }

  return (
    <>
      <Routes location={routesLocation}>
        <Route path="/welcome" element={<Navigate to="/" replace />} />
        <Route element={<Layout onOpenAbout={() => setAboutOpen(true)} />}>
          <Route index element={<MyDayScreen />} />
          <Route path="timeline" element={<TimelineScreen />} />
          <Route path="problems" element={<ProblemsScreen />} />
          <Route path="day-log" element={<DayLogScreen />} />
          <Route path="day-log/:date" element={<DayLogScreen />} />
          <Route path="projects/:slug" element={<ProjectScreen />} />
          <Route path="tasks/:id" element={<TaskDetailScreen />} />
          <Route path="initiatives" element={<InitiativesScreen />} />
          <Route path="recurring" element={<RecurringScreen />} />
          <Route path="people" element={<PeopleScreen />} />
          <Route path="settings/:tab?" element={<SettingsScreen />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      {modalTaskId && <TaskDetailModal taskId={modalTaskId} onClose={handleCloseTaskModal} />}
      {aboutDialog}
    </>
  );
}

/** Root application component with QueryClientProvider and HashRouter. */
export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <HashRouter>
        <NavigationHistoryProvider>
          <AppRoutes />
        </NavigationHistoryProvider>
      </HashRouter>
    </QueryClientProvider>
  );
}
