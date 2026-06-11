import { todayKey } from "./state.js";

const dayMs = 24 * 60 * 60 * 1000;

export function computeStats(phases, state) {
  const phaseIds = new Set(phases.map((phase) => phase.id));
  const scopedSessions = state.sessions.filter((session) => phaseIds.has(session.phaseId));
  const scopedProjects = state.projects.filter((project) => {
    if (project.trackId) return phases.some((phase) => phase.trackId === project.trackId);
    return phaseIds.has(project.phaseId);
  });
  const totalPhases = phases.length;
  const completed = phases.filter((phase) => state.donePhases.includes(phase.id)).length;
  const totalHours = phases.reduce((sum, phase) => sum + (phase.estimatedHours || 0), 0);
  const doneHours = phases
    .filter((phase) => state.donePhases.includes(phase.id))
    .reduce((sum, phase) => sum + (phase.estimatedHours || 0), 0);
  const sessionsHours = scopedSessions.reduce((sum, session) => sum + (session.minutes || 0) / 60, 0);
  const remainingHours = Math.max(totalHours - doneHours - sessionsHours * 0.25, 0);
  const hoursPerWeek = Math.max(Number(state.profile.hoursPerWeek) || 1, 1);
  const estimatedWeeks = Math.ceil(remainingHours / hoursPerWeek);
  const estimatedCompletionDate = addDays(new Date(), estimatedWeeks * 7).toISOString().slice(0, 10);
  const projectStats = computeProjectStats(scopedProjects);

  return {
    totalPhases,
    completed,
    roadmapPercent: totalPhases ? Math.round((completed / totalPhases) * 100) : 0,
    totalHours,
    doneHours: Math.round(doneHours + sessionsHours),
    sessionsHours: Math.round(sessionsHours * 10) / 10,
    remainingHours: Math.round(remainingHours),
    estimatedWeeks,
    estimatedCompletionDate,
    sessions: scopedSessions.length,
    streak: computeStreak(scopedSessions),
    weeklyMinutes: minutesForRange(scopedSessions, 7),
    monthlyMinutes: minutesForRange(scopedSessions, 30),
    commitsMade: Number(state.profile.commitsMade || 0),
    apisUsed: Number(state.profile.apisUsed || 0),
    ...projectStats
  };
}

export function computeProjectStats(projects = []) {
  const deployments = projects.filter((project) => project.liveUrl).length;
  const repos = projects.filter((project) => project.repoUrl).length;
  const averageScore = projects.length
    ? Math.round(projects.reduce((sum, project) => sum + projectScore(project), 0) / projects.length)
    : 0;
  return {
    totalProjectsBuilt: projects.filter((project) => ["done", "portfolio-ready", "production-quality"].includes(project.stage || project.status)).length,
    trackedProjects: projects.length,
    deployments,
    repos,
    averageProjectScore: averageScore
  };
}

export function projectScore(project) {
  const score = project.score || {};
  const values = ["problem", "ui", "code", "deployment", "readme"].map((key) => Number(score[key]) || 0);
  return Math.round((values.reduce((sum, value) => sum + value, 0) / (values.length * 5)) * 100);
}

export function computeStreak(sessions = []) {
  const days = new Set(sessions.map((session) => session.date || String(session.startedAt || "").slice(0, 10)));
  let count = 0;
  let cursor = new Date();
  while (days.has(todayKey(cursor))) {
    count += 1;
    cursor = addDays(cursor, -1);
  }
  return count;
}

export function heatmapDays(sessions = [], span = 91) {
  const minutesByDay = new Map();
  sessions.forEach((session) => {
    const key = session.date || String(session.startedAt || "").slice(0, 10);
    minutesByDay.set(key, (minutesByDay.get(key) || 0) + (session.minutes || 0));
  });
  return Array.from({ length: span }, (_, index) => {
    const date = addDays(new Date(), index - span + 1);
    const key = todayKey(date);
    const minutes = minutesByDay.get(key) || 0;
    return {
      date: key,
      minutes,
      level: minutes >= 90 ? 4 : minutes >= 50 ? 3 : minutes >= 25 ? 2 : minutes > 0 ? 1 : 0
    };
  });
}

export function seriesByWeek(sessions = [], weeks = 8) {
  return Array.from({ length: weeks }, (_, index) => {
    const end = addDays(new Date(), (index - weeks + 1) * 7);
    const start = addDays(end, -6);
    const minutes = sessions.reduce((sum, session) => {
      const date = new Date(session.date || session.startedAt);
      return date >= start && date <= addDays(end, 1) ? sum + (session.minutes || 0) : sum;
    }, 0);
    return {
      label: `${start.toISOString().slice(5, 10)}`,
      minutes
    };
  });
}

export function seriesByMonth(sessions = [], months = 6) {
  const now = new Date();
  return Array.from({ length: months }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - months + index + 1, 1);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    const minutes = sessions.reduce((sum, session) => {
      const sessionKey = String(session.date || session.startedAt).slice(0, 7);
      return sessionKey === key ? sum + (session.minutes || 0) : sum;
    }, 0);
    return {
      label: key.slice(5),
      minutes
    };
  });
}

export function recommendedActions(phases, state) {
  const phaseIds = new Set(phases.map((phase) => phase.id));
  const next = phases.find((phase) => !state.donePhases.includes(phase.id)) || phases.at(-1);
  const incompleteTask = [...state.tasks]
    .filter((task) => phaseIds.has(task.phaseId))
    .sort((a, b) => (a.order || 0) - (b.order || 0))
    .find((task) => !task.done);
  const stalePhase = findStalePhase(phases, state);
  const actions = [];

  if (incompleteTask) {
    actions.push({
      title: "Resume the next task",
      body: incompleteTask.title,
      phaseId: incompleteTask.phaseId,
      action: "open-planner"
    });
  }
  if (stalePhase) {
    actions.push({
      title: "Revise before it fades",
      body: `Spend 20 minutes revisiting ${stalePhase.title}.`,
      phaseId: stalePhase.id,
      action: "open-roadmap"
    });
  }
  if (next) {
    actions.push({
      title: "Next best topic",
      body: `${next.title}: ${next.build?.[0] || next.summary}`,
      phaseId: next.id,
      action: "open-roadmap"
    });
  }
  actions.push({
    title: "Fallback if tired",
    body: "Open notes, write one sentence learned, and stop cleanly.",
    phaseId: next?.id || "",
    action: "open-notes"
  });
  return actions.slice(0, 4);
}

export function achievementsEarned(achievements, stats) {
  return achievements.filter((achievement) => (stats[achievement.metric] || 0) >= achievement.target);
}

function findStalePhase(phases, state) {
  const studied = new Map();
  state.sessions.forEach((session) => {
    if (session.phaseId) studied.set(session.phaseId, session.date || String(session.startedAt).slice(0, 10));
  });
  return phases.find((phase) => {
    const last = studied.get(phase.id);
    if (!last || state.donePhases.includes(phase.id)) return false;
    return (Date.now() - new Date(last).getTime()) / dayMs >= 5;
  });
}

function minutesForRange(sessions, days) {
  const start = addDays(new Date(), -days + 1);
  return sessions.reduce((sum, session) => {
    const date = new Date(session.date || session.startedAt);
    return date >= start ? sum + (session.minutes || 0) : sum;
  }, 0);
}

function addDays(date, days) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}
