import { storage } from "./app/storage.js";
import { createStore, ensureProjectDefaults, ensureTaskDefaults, todayKey, uid } from "./app/state.js";
import { filterPhases, uniqueOptions, fuzzyScore } from "./app/search.js";
import {
  achievementsEarned,
  computeStats,
  heatmapDays,
  projectScore,
  recommendedActions,
  seriesByMonth,
  seriesByWeek
} from "./app/analytics.js";
import { markdownToHtml } from "./app/markdown.js";
import { validateResourceDatabase, validateTrackData, validateProjectsPool } from "./app/schema.js";
import { button, chip, emptyState, escapeHtml, icon, progressBar } from "./components/ui.js";

const data = {
  roadmap: null,
  tracks: [],
  resources: null,
  systems: null,
  graph: null,
  snippets: [],
  achievements: [],
  changelog: null,
  projectsPool: null,
  noteTemplates: {}
};

const ui = {
  commandOpen: false,
  commandQuery: "",
  draggedTaskId: "",
  autosaveText: "Saved",
  mobileNavOpen: false,
  filtersOpen: false,
  graphFilter: "all",
  graphZoom: 1,
  graphSelectedId: "",
  ideaTrackFilter: "all",
  ideaDifficultyFilter: "all"
};

let store;
let timerHandle = 0;

const tabs = [
  { id: "overview", label: "Today", icon: "ti-layout-dashboard", mode: "beginner" },
  { id: "roadmap", label: "Roadmap", icon: "ti-map", mode: "beginner" },
  { id: "planner", label: "Planner", icon: "ti-list-check", mode: "beginner" },
  { id: "tracks", label: "Tracks", icon: "ti-git-branch", mode: "builder" },
  { id: "projects", label: "Projects", icon: "ti-briefcase", mode: "builder" },
  { id: "analytics", label: "Analytics", icon: "ti-chart-line", mode: "builder" },
  { id: "resources", label: "Resources", icon: "ti-bookmarks", mode: "builder" },
  { id: "graph", label: "Graph", icon: "ti-git-branch", mode: "advanced" },
  { id: "research", label: "Research", icon: "ti-book", mode: "advanced" },
  { id: "fitness", label: "Fitness", icon: "ti-heart", mode: "builder" },
  { id: "settings", label: "Settings", icon: "ti-settings", mode: "beginner" }
];

init().catch((error) => {
  console.error(error);
  document.querySelector("#app").innerHTML = `
    <main class="fatal">
      <h1>Roadmap failed to load</h1>
      <p>${escapeHtml(error.message)}</p>
      <p>Run it from a local web server so JSON and markdown files can be loaded.</p>
    </main>
  `;
});

async function init() {
  await loadAllData();
  const saved = await storage.load();
  store = createStore(saved);
  applyPreferences(saved.preferences);
  bindEvents();
  store.subscribe((state) => {
    applyPreferences(state.preferences);
    render();
  });
  render();
  registerServiceWorker();
  startTimerLoop();
  checkDueReminders();
  if (!saved.profile.onboarded) openOnboarding();
}

async function loadAllData() {
  const [roadmap, aiTrack, securityTrack, fitnessTrack, resources, systems, graph, snippets, achievements, changelog, projectsPool] = await Promise.all([
    loadJson("data/roadmap.json"),
    loadJson("data/tracks/ai-ml.json"),
    loadJson("data/tracks/cybersecurity.json"),
    loadJson("data/tracks/fitness.json"),
    loadJson("data/resources.json"),
    loadJson("data/systems.json"),
    loadJson("data/graph.json"),
    loadJson("data/snippets.json"),
    loadJson("data/achievements.json"),
    loadJson("data/changelog.json"),
    loadJson("data/projects_pool.json").catch(() => ({ projects: [] }))
  ]);
  data.roadmap = validateTrackData(normalizeTrackRoadmap(roadmap, {
    id: "fullstack",
    title: "Full Stack Development",
    shortTitle: "Full Stack",
    intent: roadmap.subtitle,
    mode: "beginner",
    color: "#5b8fff"
  }));
  data.tracks = [data.roadmap, aiTrack, securityTrack, fitnessTrack].map(validateTrackData);
  data.resources = validateResourceDatabase(resources);
  data.systems = systems;
  data.graph = graph;
  data.snippets = (snippets.snippets || []).map((s) => ({
    ...s,
    code: s.code.replace(/\\n/g, "\n")
  }));
  data.achievements = achievements.achievements || [];
  data.changelog = changelog;
  data.projectsPool = validateProjectsPool(projectsPool);
  generateMissingProjects();
  await Promise.all(
    allStaticPhases().map(async (phase) => {
      data.noteTemplates[phase.id] = phase.notePath ? await loadText(phase.notePath) : defaultPhaseNote(phase);
    })
  );
}

function normalizeTrackRoadmap(roadmap, track) {
  return {
    ...roadmap,
    track,
    groups: roadmap.groups.map((group) => ({ ...group, trackId: track.id })),
    phases: roadmap.phases.map((phase) => ({
      ...phase,
      trackId: phase.trackId || track.id,
      domain: track.title
    }))
  };
}

async function loadJson(path) {
  const response = await fetch(path, { cache: "no-store" });
  if (!response.ok) throw new Error(`Could not load ${path}`);
  return response.json();
}

async function loadText(path) {
  const response = await fetch(path, { cache: "no-store" });
  return response.ok ? response.text() : "";
}

function allStaticPhases() {
  return data.tracks.flatMap((track) => track.phases || []);
}

function allPhases() {
  return [...allStaticPhases(), ...store.get().customPhases];
}

function activeTrackId(state = store.get()) {
  return state.preferences.activeTrack || state.filters.track || "fullstack";
}

function phasesForTrack(phases, state = store.get()) {
  const trackId = activeTrackId(state);
  return trackId === "all" ? phases : phases.filter((phase) => phase.trackId === trackId);
}

function trackById(id) {
  return data.tracks.find((track) => track.track.id === id)?.track || data.roadmap.track;
}

function activeTrack(state = store.get()) {
  return trackById(activeTrackId(state));
}

function phaseIds(phases) {
  return new Set(phases.map((phase) => phase.id));
}

function taskTrackId(task, phases = allPhases()) {
  return phases.find((phase) => phase.id === task.phaseId)?.trackId || task.trackId || "fullstack";
}

function projectTrackId(project, phases = allPhases()) {
  return project.trackId || phases.find((phase) => phase.id === project.phaseId)?.trackId || "fullstack";
}

function recordTrackId(record, phases = allPhases()) {
  return record.trackId || phases.find((phase) => phase.id === record.phaseId)?.trackId || "fullstack";
}

function scopedTasks(state, phases) {
  const trackId = activeTrackId(state);
  const ids = phaseIds(phases);
  return state.tasks.filter((task) => taskTrackId(task) === trackId && ids.has(task.phaseId));
}

function scopedSessions(state, phases) {
  const ids = phaseIds(phases);
  return state.sessions.filter((session) => ids.has(session.phaseId));
}

function scopedProjects(state, phases) {
  const trackId = activeTrackId(state);
  return state.projects.filter((project) => projectTrackId(project) === trackId);
}

function scopedDebugLogs(state) {
  const trackId = activeTrackId(state);
  return (state.debugLogs || []).filter((log) => recordTrackId(log) === trackId);
}

function scopedResearchItems(state) {
  const trackId = activeTrackId(state);
  return (data.resources?.researchItems || []).filter((item) => item.trackId === trackId);
}

function scopedConceptLinks(state) {
  const trackId = activeTrackId(state);
  return (data.resources?.conceptLinks || []).filter((link) => link.trackId === trackId || link.scope === "shared");
}

function snippetsForTrack(state, phases) {
  const ids = new Set(phases.flatMap((phase) => phase.snippets || []));
  return data.snippets.filter((snippet) => snippet.trackId === activeTrackId(state) || ids.has(snippet.id));
}

function defaultProjectPhaseId(trackId) {
  const track = data.tracks.find((item) => item.track.id === trackId);
  const projectPhase = track?.phases?.find((phase) => (phase.tags || []).includes("projects") || (phase.tags || []).includes("portfolio"));
  return projectPhase?.id || track?.phases?.at(-1)?.id || "p9";
}

function projectStageLabel(stage = "tiny") {
  const labels = {
    tiny: "Tiny project",
    working: "Working project",
    deployable: "Deployable project",
    "portfolio-ready": "Portfolio-ready project",
    "production-quality": "Production-quality project"
  };
  return labels[stage] || titleCase(stage);
}

function starterProjectTitle(trackId) {
  const titles = {
    fullstack: "New full stack proof project",
    "ai-ml": "New AI/ML proof project",
    cybersecurity: "New security case study",
    fitness: "New fitness consistency target"
  };
  return titles[trackId] || "New proof project";
}

function groupsForPhases(phases) {
  const groupIds = new Set(phases.map((phase) => phase.groupId));
  return data.tracks.flatMap((track) => track.groups || []).filter((group) => groupIds.has(group.id));
}

function phaseById(id) {
  return allPhases().find((phase) => phase.id === id) || allPhases()[0];
}

function defaultPhaseNote(phase) {
  const ignoreList = phase.ignoreEarly || trackIgnoreDefaults(phase.trackId);
  return `# ${phase.title}\n\n## Why this matters\n${phase.beginner || phase.summary}\n\n## Notes\n- Primary outcome: ${phase.build?.[0] || phase.summary}\n- Dependencies: ${(phase.dependencies || []).join(", ") || "None"}\n\n## What to ignore for now\n${ignoreList.map((item) => `- ${item}`).join("\n")}\n\n## Completion proof\n${(phase.validation || []).map((item) => `- ${item}`).join("\n") || "- Add one practical proof artifact."}`;
}

function render() {
  try {
    const state = store.get();
    const phases = phasesForTrack(allPhases(), state);
    const stats = computeStats(phases, state);

    renderChrome(state, stats, phases);
    renderActivePane(state, stats, phases);
    renderCommandPalette(state, phases, stats);
    renderFocusOverlay(state, phases);
    renderOnboarding(state);
  } catch (error) {
    console.error(error);
    showToast("Something went sideways. Your saved data is still intact.");
  }
}

function renderChrome(state, stats, phases) {
  const next = phases.find((phase) => !state.donePhases.includes(phase.id)) || phases.at(-1);
  document.querySelector("#progressCircle").style.setProperty("--progress", `${stats.roadmapPercent}%`);
  document.querySelector("#progressText").textContent = `${stats.roadmapPercent}%`;
  document.querySelector("#progressDetail").textContent = `${stats.completed} of ${stats.totalPhases}`;
  document.querySelector("#phaseHint").textContent = stats.completed === stats.totalPhases ? "Roadmap complete." : `Next: ${next?.title || "Plan"}`;
  document.querySelector("#autosaveState").textContent = ui.autosaveText;

  document.querySelector("#desktopNav").innerHTML = progressiveNav(state);
  document.querySelector("#mobileNav").innerHTML = ["overview", "roadmap", "planner", "tracks", "analytics"]
    .map((id) => navButton(tabs.find((tab) => tab.id === id), state.tab))
    .join("");

  document.querySelector("#notificationRail").innerHTML = dueNotifications(state)
    .map((notice) => `<button class="notice" type="button" data-tab="planner">${icon("ti-bell")}<span>${escapeHtml(notice)}</span></button>`)
    .join("");
}

function progressiveNav(state) {
  const mode = state.preferences.complexityMode || "beginner";
  const beginner = tabs.filter((tab) => tab.mode === "beginner");
  const builder = tabs.filter((tab) => tab.mode === "builder");
  const advanced = tabs.filter((tab) => tab.mode === "advanced");
  return `
    <div class="mode-switch" aria-label="Complexity mode">
      ${["beginner", "builder", "advanced"].map((item) => `
        <button class="${mode === item ? "is-active" : ""}" type="button" data-mode="${item}">${escapeHtml(titleCase(item))}</button>
      `).join("")}
    </div>
    <div class="nav-section">${beginner.map((tab) => navButton(tab, state.tab)).join("")}</div>
    <div class="nav-details ${mode === "beginner" ? "is-muted" : ""}">
      <div class="nav-summary">Builder systems</div>
      <div class="nav-section">${builder.map((tab) => navButton(tab, state.tab)).join("")}</div>
    </div>
    <div class="nav-details ${mode !== "advanced" ? "is-muted" : ""}">
      <div class="nav-summary">Advanced systems</div>
      <div class="nav-section">${advanced.map((tab) => navButton(tab, state.tab)).join("")}</div>
    </div>
  `;
}

function navButton(tab, active) {
  if (!tab) return "";
  return `
    <button class="nav-item ${active === tab.id ? "is-active" : ""}" type="button" data-tab="${tab.id}" aria-current="${active === tab.id ? "page" : "false"}">
      ${icon(tab.icon)}
      <span>${escapeHtml(tab.label)}</span>
    </button>
  `;
}

function renderActivePane(state, stats, phases) {
  document.querySelectorAll(".pane").forEach((pane) => {
    pane.hidden = pane.id !== `pane-${state.tab}`;
  });

  const renderers = {
    overview: renderOverview,
    roadmap: renderRoadmap,
    planner: renderPlanner,
    tracks: renderTracks,
    projects: renderProjects,
    analytics: renderAnalytics,
    graph: renderGraph,
    resources: renderResources,
    research: renderResearch,
    fitness: renderFitness,
    settings: renderSettings
  };
  renderers[state.tab]?.(state, stats, phases);
}

function renderOverview(state, stats, phases) {
  const track = activeTrack(state);
  const trackTasks = scopedTasks(state, phases);
  const todayTasks = tasksForDate({ ...state, tasks: trackTasks }, todayKey()).filter((task) => !task.done);
  const actions = recommendedActions(phases, state);
  const next = actions[0];
  const heat = heatmapDays(scopedSessions(state, phases), 28);
  const resumePhase = phaseById(state.resume.phaseId || state.activePhase);

  document.querySelector("#pane-overview").innerHTML = `
    <section class="track-scope" style="--track:${escapeHtml(track.color)}">
      <span>${icon("ti-map")} Active track</span>
      <strong>${escapeHtml(track.title)}</strong>
      <small>${escapeHtml(track.intent)}</small>
    </section>
    <section class="quick-grid today-grid" aria-label="Today summary">
      <article class="panel next-panel today-hero">
        <div class="panel-kicker">${icon("ti-sparkles")} Recommended next action</div>
        <h2 class="panel-title">${escapeHtml(next?.title || "Plan today")}</h2>
        <p class="panel-copy">${escapeHtml(next?.body || "Add one task and start one focus block.")}</p>
        <div class="resume-strip">
          <span>${icon(resumePhase?.icon || "ti-map")} Resume</span>
          <strong>${escapeHtml(resumePhase?.title || "Focus Reset")}</strong>
          <small>${escapeHtml(resumePhase?.summary || "Pick one clear task and start.")}</small>
        </div>
        <div class="action-row">
          ${button({ label: "Start focus", iconName: "ti-player-play", variant: "primary", attrs: `data-start-focus="${escapeHtml(todayTasks[0]?.id || "")}"` })}
          ${button({ label: "Resume", iconName: "ti-refresh", attrs: "data-resume" })}
          ${button({ label: "Plan today", iconName: "ti-calendar-plus", attrs: "data-tab='planner'" })}
        </div>
      </article>
      <article class="panel stat-panel">
        <span>${icon("ti-flame")} Study streak</span>
        <strong>${stats.streak} days</strong>
        <small>${stats.weeklyMinutes} minutes this week</small>
      </article>
      <article class="panel stat-panel">
        <span>${icon("ti-calendar-stats")} Estimated completion</span>
        <strong>${escapeHtml(stats.estimatedCompletionDate)}</strong>
        <small>${stats.remainingHours} hours remaining at ${state.profile.hoursPerWeek}h/week</small>
      </article>
      <article class="panel stat-panel">
        <span>${icon("ti-briefcase")} Portfolio proof</span>
        <strong>${stats.totalProjectsBuilt}/${stats.trackedProjects}</strong>
        <small>${stats.deployments} live deployments, ${stats.repos} repos</small>
      </article>
    </section>

    <section class="layout-2">
      <article class="panel">
        <div class="section-head">
          <div>
            <p class="eyebrow">Today</p>
            <h2>Today's Tasks</h2>
          </div>
          ${button({ label: "Add task", iconName: "ti-plus", attrs: "data-tab='planner'" })}
        </div>
        <div class="task-list drop-zone" data-drop-zone>
          ${todayTasks.length ? todayTasks.map((task) => taskItem(task, phases, true)).join("") : emptyState("ti-list-check", "No tasks for today", "Add one focused task, then keep the day simple.")}
        </div>
      </article>
      <article class="panel">
        <div class="section-head">
          <div>
            <p class="eyebrow">Momentum</p>
            <h2>Recent Study Heatmap</h2>
          </div>
          <span class="count-pill">${stats.sessionsHours}h logged</span>
        </div>
        ${renderHeatmap(heat)}
        <div class="momentum-row">
          <span><strong>${stats.weeklyMinutes}</strong> min this week</span>
          <span><strong>${stats.monthlyMinutes}</strong> min this month</span>
          <span><strong>${stats.remainingHours}</strong> h remaining</span>
        </div>
        <div class="mini-actions">
          ${actions.map((action) => `
            <button class="mini-action" type="button" data-open-phase="${escapeHtml(action.phaseId || "")}" data-tab="${action.action === "open-planner" ? "planner" : "roadmap"}">
              <strong>${escapeHtml(action.title)}</strong>
              <span>${escapeHtml(action.body)}</span>
            </button>
          `).join("")}
        </div>
      </article>
    </section>
  `;
}

function renderRoadmap(state, stats, phases) {
  const filtered = filterPhases(phases, state);
  const groups = groupsForPhases(filtered);
  const difficultyOptions = ["beginner", "intermediate", "advanced"];
  const years = uniqueOptions(phases, "year");
  const tech = uniqueOptions(phases, "technologies");
  const tags = uniqueOptions(phases, "tags");
  const activeFilters = [
    activeTrackId(state) !== "fullstack" ? ["Track", trackById(activeTrackId(state)).shortTitle || trackById(activeTrackId(state)).title] : null,
    state.filters.status !== "all" ? ["Status", state.filters.status] : null,
    state.filters.difficulty !== "all" ? ["Difficulty", state.filters.difficulty] : null,
    state.filters.year !== "all" ? ["Year", state.filters.year] : null,
    state.filters.technology !== "all" ? ["Tech", state.filters.technology] : null,
    state.filters.tag !== "all" ? ["Tag", state.filters.tag] : null
  ].filter(Boolean);

  document.querySelector("#pane-roadmap").innerHTML = `
    <section class="filter-shell sticky-tools" aria-label="Roadmap filters">
      <div class="toolbar primary-filter-row" role="search">
        <label class="search" for="searchInput">${icon("ti-search")}<input id="searchInput" type="search" value="${escapeHtml(state.query)}" placeholder="Search topics, tech, projects..." autocomplete="off"></label>
        ${select("trackFilter", activeTrackId(state), data.tracks.map((track) => [track.track.id, track.track.shortTitle || track.track.title]))}
        ${select("statusFilter", state.filters.status, [["all", "All phases"], ["incomplete", "Incomplete only"]])}
        <button class="btn ghost compact-btn" type="button" data-toggle-filters aria-expanded="${ui.filtersOpen}">${icon("ti-settings")}<span>Filters</span></button>
        <span class="count-pill">${filtered.length}/${phases.length} shown</span>
      </div>
      <div class="filter-chip-row">
        ${activeFilters.length ? activeFilters.map(([label, value]) => `<span class="filter-chip">${escapeHtml(label)}: ${escapeHtml(titleCase(value))}</span>`).join("") : `<span class="filter-chip is-muted">No advanced filters</span>`}
      </div>
      <div class="advanced-filters ${ui.filtersOpen ? "is-open" : ""}">
        ${select("difficultyFilter", state.filters.difficulty, [["all", "Any difficulty"], ...difficultyOptions.map((value) => [value, titleCase(value)])])}
        ${select("yearFilter", state.filters.year, [["all", "Any year"], ...years.map((value) => [value, value])])}
        ${select("technologyFilter", state.filters.technology, [["all", "Any tech"], ...tech.map((value) => [value, value])])}
        ${select("tagFilter", state.filters.tag, [["all", "Any tag"], ...tags.map((value) => [value, value])])}
      </div>
    </section>
    <div class="roadmap-list">
      ${filtered.length ? groups.map((group) => {
        const cards = filtered.filter((phase) => phase.groupId === group.id);
        if (!cards.length) return "";
        return `<div class="group-label">${escapeHtml(group.title)}</div>${cards.map((phase) => phaseCard(phase, state, stats)).join("")}`;
      }).join("") : emptyState("ti-search", "No matching phase", "Try a broader term or clear one of the filters.")}
    </div>
  `;
}

function phaseCard(phase, state) {
  const progress = state.phaseProgress[phase.id] || {};
  const done = state.donePhases.includes(phase.id);
  const open = state.openPhase === phase.id;
  const readiness = phaseReadiness(phase, state);
  const note = state.notes[phase.id] ?? data.noteTemplates[phase.id] ?? "";
  const sessions = state.sessions.filter((session) => session.phaseId === phase.id);
  const ignoreList = phase.ignoreEarly || trackIgnoreDefaults(phase.trackId);

  return `
    <article class="phase-card ${done ? "is-done" : ""} ${open ? "is-open" : ""}" style="--phase:${escapeHtml(phase.color)}" id="phase-${escapeHtml(phase.id)}">
      <button class="phase-head" type="button" data-toggle-phase="${escapeHtml(phase.id)}" aria-expanded="${open}">
        <span class="phase-icon">${icon(phase.icon)}</span>
        <span class="phase-main">
          <span class="phase-title">${done ? icon("ti-circle-check") : ""}${escapeHtml(phase.title)}</span>
          <span class="phase-summary">${escapeHtml(phase.summary)}</span>
        </span>
        <span class="phase-score" aria-label="${readiness}% readiness"><strong>${readiness}%</strong><small>ready</small></span>
        <span class="badge">${icon("ti-clock")}${escapeHtml(phase.timeline)}</span>
        <span class="chev">${icon("ti-chevron-down")}</span>
      </button>
      <div class="phase-body">
        <div class="phase-meta">
          ${chip(phase.year)}
          ${chip(titleCase(phase.difficulty))}
          ${(phase.tags || []).map((tag) => chip(`#${tag}`)).join("")}
        </div>
        <div class="beginner-note"><strong>Beginner note:</strong> ${escapeHtml(phase.beginner)}</div>
        <div class="phase-guidance">
          <details open>
            <summary><strong>${icon("ti-school")} Skill depth</strong><span class="count-pill">${escapeHtml(skillDepthLabel(readiness))}</span></summary>
            <div class="depth-grid">
              ${skillDepthModel().map((level) => `<span class="${readiness >= level.min ? "is-on" : ""}">${escapeHtml(level.label)}</span>`).join("")}
            </div>
          </details>
          <details>
            <summary><strong>${icon("ti-eraser")} What to ignore for now</strong><span class="count-pill">${ignoreList.length}</span></summary>
            <ul class="ignore-list">${ignoreList.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
          </details>
        </div>
        <div class="cols">
          <div>
            <div class="block-title">${icon("ti-list-check")} Learn in this order</div>
            ${checkList(phase.id, "learn", phase.learn, progress)}
          </div>
          <div>
            <div class="block-title">${icon("ti-link")} Resources</div>
            ${resourceList(phase)}
          </div>
        </div>
        <div class="cols">
          <div>
            <div class="block-title">${icon("ti-tool")} Build before moving on</div>
            ${checkList(phase.id, "build", phase.build, progress)}
          </div>
          <div>
            <div class="block-title">${icon("ti-shield-check")} Validation</div>
            ${checkList(phase.id, "validation", phase.validation || [], progress)}
          </div>
        </div>
        <div class="note-editor">
          <div class="section-head compact">
            <div>
              <p class="eyebrow">Markdown notes</p>
              <h3>${escapeHtml(phase.title)} notes</h3>
            </div>
            <span class="count-pill">${sessions.length} sessions</span>
          </div>
          <textarea data-note="${escapeHtml(phase.id)}" aria-label="${escapeHtml(phase.title)} markdown notes">${escapeHtml(note)}</textarea>
          <div class="markdown-preview">${markdownToHtml(note)}</div>
        </div>
        <div class="phase-actions">
          <div class="readiness">
            <strong>${readiness}% readiness</strong>
            ${progressBar(readiness, `${phase.title} readiness`)}
          </div>
          ${button({ label: done ? "Unmark phase" : readiness >= 60 ? "Mark phase done" : "Add more proof", iconName: done ? "ti-x" : "ti-check", variant: done ? "danger" : "primary", attrs: `data-complete-phase="${escapeHtml(phase.id)}" ${!done && readiness < 60 ? "aria-disabled='true'" : ""}` })}
          ${button({ label: "Copy help prompt", iconName: "ti-clipboard", attrs: `data-copy-prompt="${escapeHtml(phase.id)}"` })}
          ${button({ label: "Plan task", iconName: "ti-calendar-plus", attrs: `data-plan-phase="${escapeHtml(phase.id)}"` })}
        </div>
      </div>
    </article>
  `;
}

function checkList(phaseId, type, items, progress) {
  if (!items?.length) return emptyState("ti-circle", "No checklist yet", "Add your own notes for this phase.");
  return `
    <ul class="task-checks">
      ${items.map((item, index) => {
        const key = `${type}:${index}`;
        const on = Boolean(progress[key]);
        return `
          <li>
            <button class="check-row ${on ? "is-on" : ""}" type="button" data-phase-progress="${escapeHtml(phaseId)}" data-progress-key="${escapeHtml(key)}" aria-pressed="${on}">
              <span class="box" aria-hidden="true"></span>
              <span>${escapeHtml(item)}</span>
            </button>
          </li>
        `;
      }).join("")}
    </ul>
  `;
}

function resourceList(phase) {
  return `
    <ul class="resource-list">
      ${(phase.resources || []).map((res, index) => `
        <li>
          ${icon(res.icon)}
          <span>
            <strong>${escapeHtml(res.role)}:</strong>
            <a href="${escapeHtml(res.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(res.name)}</a>
            <small>${escapeHtml(res.note)}</small>
            <span class="resource-actions">
              <button type="button" data-bookmark-resource="${escapeHtml(phase.id)}:${index}" aria-label="Bookmark ${escapeHtml(res.name)}">${icon("ti-bookmark")}</button>
              <button type="button" data-rate-resource="${escapeHtml(phase.id)}:${index}:1" aria-label="Rate ${escapeHtml(res.name)} 1 star">${icon("ti-star")}</button>
              <button type="button" data-rate-resource="${escapeHtml(phase.id)}:${index}:5" aria-label="Rate ${escapeHtml(res.name)} 5 stars">${icon("ti-stars")}</button>
            </span>
          </span>
        </li>
      `).join("")}
    </ul>
  `;
}

function renderPlanner(state, stats, phases) {
  const today = todayKey();
  const trackTasks = scopedTasks(state, phases);
  const scopedState = { ...state, tasks: trackTasks };
  const todaysTasks = tasksForDate(scopedState, today);
  const backlog = trackTasks.filter((task) => task.date !== today && !task.done).sort((a, b) => (a.date || "").localeCompare(b.date || ""));

  document.querySelector("#pane-planner").innerHTML = `
    <section class="layout-2">
      <article class="panel">
        <div class="section-head">
          <div>
            <p class="eyebrow">Plan</p>
            <h2>Daily Task Planner</h2>
          </div>
          <span class="count-pill">${todaysTasks.filter((task) => task.done).length}/${todaysTasks.length} today</span>
        </div>
        <form class="task-form" data-task-form>
          <input name="title" required placeholder="Task title, e.g. Build responsive card grid" aria-label="Task title">
          ${phaseSelect(phases, "phaseId", state.activePhase)}
          <input name="date" type="date" value="${today}" aria-label="Task date">
          <input name="deadline" type="date" aria-label="Deadline">
          <select name="difficulty" aria-label="Difficulty">
            <option value="easy">Easy</option>
            <option value="medium" selected>Medium</option>
            <option value="hard">Hard</option>
          </select>
          <input name="estimateMinutes" type="number" min="5" step="5" value="25" aria-label="Estimated minutes">
          <select name="recurrence" aria-label="Recurring study session">
            <option value="none">No repeat</option>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
          </select>
          <button class="btn primary" type="submit">${icon("ti-plus")}<span>Add</span></button>
        </form>
        <div class="task-list drop-zone" data-drop-zone>
          ${todaysTasks.length ? todaysTasks.sort((a, b) => (a.order || 0) - (b.order || 0)).map((task) => taskItem(task, phases, true)).join("") : emptyState("ti-calendar", "Today is empty", `Add one focused ${activeTrack(state).shortTitle || "track"} task or plan from a phase.`)}
        </div>
      </article>
      <article class="panel">
        <div class="section-head">
          <div>
            <p class="eyebrow">Upcoming</p>
            <h2>Deadlines And Recurring Work</h2>
          </div>
          ${button({ label: "Clear done", iconName: "ti-eraser", attrs: "data-clear-done" })}
        </div>
        <div class="stack">
          ${backlog.length ? backlog.slice(0, 12).map((task) => taskItem(task, phases, false)).join("") : emptyState("ti-hourglass-empty", "No backlog", "Recurring sessions and deadlines for this track will appear here.")}
        </div>
      </article>
    </section>
  `;
}

function renderTracks(state, stats, phases) {
  const all = allPhases();
  document.querySelector("#pane-tracks").innerHTML = `
    <section class="panel">
      <div class="section-head">
        <div>
          <p class="eyebrow">Progressive complexity</p>
          <h2>Learning Tracks</h2>
        </div>
        <span class="count-pill">${escapeHtml(titleCase(state.preferences.complexityMode || "beginner"))} mode</span>
      </div>
      <p class="panel-copy">Start narrow, then expose deeper systems when they are useful. Nothing is removed; advanced tracks stay folded until you need them.</p>
      <div class="track-grid">
        ${data.tracks.map((trackData) => {
          const track = trackData.track;
          const trackPhases = all.filter((phase) => phase.trackId === track.id);
          const done = trackPhases.filter((phase) => state.donePhases.includes(phase.id)).length;
          const pct = trackPhases.length ? Math.round((done / trackPhases.length) * 100) : 0;
          const active = activeTrackId(state) === track.id;
          return `
            <article class="track-card ${active ? "is-active" : ""}" style="--track:${escapeHtml(track.color)}">
              <div class="section-head compact">
                <div>
                  <p class="eyebrow">${escapeHtml(titleCase(track.mode || "builder"))}</p>
                  <h3>${escapeHtml(track.title)}</h3>
                </div>
                <span class="count-pill">${pct}%</span>
              </div>
              <p>${escapeHtml(track.intent)}</p>
              ${progressBar(pct, `${track.title} progress`)}
              <div class="phase-meta">
                ${chip(`${trackPhases.length} phases`)}
                ${chip(`${trackData.groups?.length || 0} groups`)}
              </div>
              <div class="action-row">
                ${button({ label: active ? "Active" : "Open track", iconName: "ti-map", variant: active ? "primary" : "", attrs: `data-set-track="${escapeHtml(track.id)}"` })}
              </div>
            </article>
          `;
        }).join("")}
      </div>
    </section>
  `;
}

function taskItem(task, phases, draggable) {
  const phase = phases.find((item) => item.id === task.phaseId);
  const overdue = task.deadline && !task.done && task.deadline < todayKey();
  return `
    <article class="task-item ${task.done ? "is-done" : ""} ${overdue ? "is-overdue" : ""}" draggable="${draggable}" data-task-id="${escapeHtml(task.id)}">
      <button class="box-button" type="button" data-toggle-task="${escapeHtml(task.id)}" aria-label="${task.done ? "Mark task incomplete" : "Mark task complete"}">${task.done ? icon("ti-check") : ""}</button>
      <div>
        <strong>${escapeHtml(task.title)}</strong>
        <span>${escapeHtml(phase?.title || "Custom")} ${task.deadline ? `- due ${escapeHtml(task.deadline)}` : ""}</span>
        <div class="phase-meta">
          ${chip(task.difficulty)}
          ${chip(`${task.estimateMinutes || 25}m`)}
          ${task.recurrence !== "none" ? chip(task.recurrence) : ""}
        </div>
      </div>
      <div class="task-actions">
        <button type="button" data-start-focus="${escapeHtml(task.id)}" aria-label="Start focus session">${icon("ti-player-play")}</button>
        <button type="button" data-delete-task="${escapeHtml(task.id)}" aria-label="Delete task">${icon("ti-trash")}</button>
      </div>
    </article>
  `;
}

function generateMissingProjects() {
  if (!data.projectsPool) {
    data.projectsPool = { projects: [] };
  }
  let pool = data.projectsPool.projects || [];
  const tracks = ["fullstack", "ai-ml", "cybersecurity", "fitness"];
  const targetCount = 100;
  
  tracks.forEach(trackId => {
    const existing = pool.filter(p => p.trackId === trackId);
    
    if (trackId === "fitness") {
      const calisthenicsTemplates = [
        {
          id: "proj-ft-cali-001",
          trackId: "fitness",
          title: "Knuckle Conditioning & Push-Up Alignment",
          summary: "Establish a fist-supported push-up routine on the floor to condition knuckle skin and ensure straight wrist alignment.",
          tech: ["Bodyweight", "Knuckles Conditioning"],
          deliverables: [
            "Log set volume of kneeling or full knuckle push-ups",
            "Monitor wrist straightness and fist skin comfort notes",
            "Incorporate wrist extensor stretch routines after sets"
          ],
          difficulty: "intermediate",
          phaseId: "fit3",
          milestone: "Calisthenics Mastery"
        },
        {
          id: "proj-ft-cali-002",
          trackId: "fitness",
          title: "Active Scapula & Bar Hangs Log",
          summary: "Track progressive bar hangs and active scapular pulls to prepare shoulder tendons for dynamic calisthenics work.",
          tech: ["Bodyweight", "Bar hangs", "Shoulder Health"],
          deliverables: [
            "Track active hang hold duration (goal 60s)",
            "Perform three sets of 10 controlled scapular pulls daily",
            "Document shoulder extension flexibility changes weekly"
          ],
          difficulty: "intermediate",
          phaseId: "fit3",
          milestone: "Calisthenics Mastery"
        },
        {
          id: "proj-ft-cali-003",
          trackId: "fitness",
          title: "Knuckle-Supported Floor L-Sit",
          summary: "Track floor core compression holds using knuckles/fists for ground clearance, bypassing wrist strain.",
          tech: ["Bodyweight", "Knuckles L-Sit", "Core"],
          deliverables: [
            "Log tuck L-sit hold durations on knuckles",
            "Record floor compression leg lifts reps daily",
            "Measure hamstring flexibility improvement goals weekly"
          ],
          difficulty: "intermediate",
          phaseId: "fit3",
          milestone: "Calisthenics Mastery"
        },
        {
          id: "proj-ft-cali-004",
          trackId: "fitness",
          title: "Pull-Up Volume & Form Accumulator",
          summary: "Structure a bar pull-up volume routine focusing on eccentric controls and hollow-body alignment.",
          tech: ["Bodyweight", "Bar", "Overload"],
          deliverables: [
            "Log weekly total pull-up repetitions",
            "Track timing of 5-second slow eccentric descents",
            "Enforce a strict hollow body alignment (no arching back)"
          ],
          difficulty: "advanced",
          phaseId: "fit4",
          milestone: "Calisthenics Mastery"
        },
        {
          id: "proj-ft-cali-005",
          trackId: "fitness",
          title: "Chest-to-Wall Handstand Balance",
          summary: "Log chest-to-wall handstand balance drills on the floor, focusing on wrist flexor knuckle pressure.",
          tech: ["Bodyweight", "Balance", "Handstand"],
          deliverables: [
            "Record daily duration of chest-to-wall holds (goal 45s)",
            "Track active finger-pressing adjustments for balance",
            "Log wrist and wrist flexor warm-ups daily"
          ],
          difficulty: "advanced",
          phaseId: "fit4",
          milestone: "Calisthenics Mastery"
        },
        {
          id: "proj-ft-cali-006",
          trackId: "fitness",
          title: "Bar Muscle-Up & High Pull-Up Plan",
          summary: "Transition dynamic pulling power into high bar pull-ups and straight-bar dip transitions.",
          tech: ["Bodyweight", "Bar", "Muscle-Up"],
          deliverables: [
            "Log explosive chest-to-bar/hip-to-bar pull-ups volume",
            "Track straight-bar dip lockout performance sets",
            "Note elbow joint sensation and shoulder alignment notes"
          ],
          difficulty: "advanced",
          phaseId: "fit4",
          milestone: "Calisthenics Mastery"
        }
      ];
      
      calisthenicsTemplates.forEach(tmpl => {
        if (!pool.some(p => p.id === tmpl.id || p.title === tmpl.title)) {
          pool.push(tmpl);
        }
      });
      return;
    }
    
    const needed = targetCount - existing.length;
    if (needed <= 0) return;
    
    for (let i = 0; i < needed; i++) {
      const idx = existing.length + i + 1;
      const difficulty = idx <= 35 ? "beginner" : (idx <= 70 ? "intermediate" : "advanced");
      let phaseId = "p0";
      let milestone = "";
      
      if (trackId === "fullstack") {
        if (difficulty === "beginner") {
          phaseId = `p${i % 3}`;
          milestone = "Frontend Foundations";
        } else if (difficulty === "intermediate") {
          phaseId = `p${3 + (i % 3)}`;
          milestone = "Full Stack Integration";
        } else {
          phaseId = `p${6 + (i % 5)}`;
          milestone = "Full Stack Mastery Capstone";
        }
      } else if (trackId === "ai-ml") {
        if (difficulty === "beginner") {
          phaseId = `p${i % 3}`;
          milestone = "Math & Data Wrangling";
        } else if (difficulty === "intermediate") {
          phaseId = `p${3 + (i % 3)}`;
          milestone = "Model Pipelines & Engineering";
        } else {
          phaseId = `p${6 + (i % 5)}`;
          milestone = "Production AI/ML Systems";
        }
      } else if (trackId === "cybersecurity") {
        if (difficulty === "beginner") {
          phaseId = `p${i % 3}`;
          milestone = "Security Fundamentals";
        } else if (difficulty === "intermediate") {
          phaseId = `p${3 + (i % 3)}`;
          milestone = "Defensive Engineering & Auditing";
        } else {
          phaseId = `p${6 + (i % 5)}`;
          milestone = "Offensive Ops & Enterprise Sec";
        }
      }
      
      let newProj = {};
      if (trackId === "fullstack") {
        const fullstackTemplates = [
          {
            title: "Micro-frontend Dashboard",
            summary: "Create a modular portal dashboard loading independent sub-applications dynamically.",
            tech: ["HTML5", "CSS3", "JavaScript", "Webpack"],
            deliverables: ["Coordinate route states across micro-apps", "Establish micro-frontends sandboxed styling", "Build shared session client stores"]
          },
          {
            title: "OAuth2 Identity Server",
            summary: "Develop a central authentication provider node validating grant codes and issuing signed JWT profiles.",
            tech: ["Node.js", "Express", "PostgreSQL", "JWT"],
            deliverables: ["Validate client credentials and authorization codes", "Generate signed asymmetric token pairs", "Support standard token validation callback hooks"]
          },
          {
            title: "Rate Limiter Web Middleware",
            summary: "Build an API rate limiting middleware utilizing Redis sliding-window memory records.",
            tech: ["JavaScript", "Node.js", "Redis", "Express"],
            deliverables: ["Track client requests in sliding windows using Redis", "Expose custom rate limit HTTP headers", "Block requests exceeding safety limits"]
          },
          {
            title: "GeoJSON Map Visualizer",
            summary: "Design a map interface that parses GeoJSON assets and plots live interactive pins.",
            tech: ["HTML5", "CSS3", "JavaScript", "Leaflet"],
            deliverables: ["Render geographic coordinate maps", "Implement clickable markers displaying info bubbles", "Filter map items dynamically by properties"]
          },
          {
            title: "Collaborative Kanban Canvas",
            summary: "Construct a project management board with drag-and-drop actions synced via live server channels.",
            tech: ["React", "Socket.io", "CSS3"],
            deliverables: ["Build dragging list interfaces", "Broadcast position updates to active users", "Persist state shifts inside DB stores"]
          },
          {
            title: "Dynamic JSON Schema Validator",
            summary: "Create a web utility that validates JSON data files against custom schemas in real-time.",
            tech: ["HTML5", "JavaScript", "CSS3"],
            deliverables: ["Parse and format complex JSON inputs", "Highlight syntax and schema mismatch lines", "Support pre-configured audit rules"]
          },
          {
            title: "GraphQL Gateway Service",
            summary: "Build a central gateway unifying multiple REST endpoints under a single query schema.",
            tech: ["Node.js", "GraphQL", "Express"],
            deliverables: ["Establish queries and mutation schema maps", "Resolve queries by pooling sub-REST queries", "Optimize performance with batch caching"]
          },
          {
            title: "Dockerized App Cluster",
            summary: "Build a cluster environment running multi-container stacks linked via overlay networks.",
            tech: ["Docker", "Docker Compose", "Nginx"],
            deliverables: ["Configure balanced reverse proxy paths", "Scale application containers dynamically", "Expose healthy resource nodes only"]
          },
          {
            title: "Markdown Blog Compiler",
            summary: "Build a static blog engine parsing Markdown text documents and outputting optimized HTML blogs.",
            tech: ["Node.js", "Markdown", "HTML5", "CSS3"],
            deliverables: ["Scan directory and build index manifests", "Parse Markdown text files to HTML posts", "Apply responsive global CSS styling"]
          },
          {
            title: "Database Migration Engine",
            summary: "Develop a migration manager executing schema change updates and rolling back failures safely.",
            tech: ["JavaScript", "Node.js", "PostgreSQL"],
            deliverables: ["Read structured migration files sequentially", "Execute statements inside transactions", "Log executed histories inside migration logs"]
          }
        ];
        const tmpl = fullstackTemplates[i % fullstackTemplates.length];
        newProj = {
          id: `proj-fs-gen-${idx}`,
          trackId,
          difficulty,
          phaseId,
          title: `${tmpl.title} ${Math.floor(idx/10) || ""}`,
          summary: tmpl.summary,
          tech: tmpl.tech,
          deliverables: tmpl.deliverables,
          milestone
        };
      } else if (trackId === "ai-ml") {
        const aimlTemplates = [
          {
            title: "Time-Series Forecaster",
            summary: "Build a prediction routine forecasting trends using historical CSV datasets.",
            tech: ["Python", "Pandas", "scikit-learn"],
            deliverables: ["Implement rolling window feature sets", "Train regressor models on sequences", "Evaluate MSE and MAPE metrics"]
          },
          {
            title: "MNIST Classifier Grid",
            summary: "Build a handwriting recognizer utilizing custom convolutional layers.",
            tech: ["Python", "PyTorch", "NumPy"],
            deliverables: ["Load and normalize digit pixel images", "Build network training loops", "Plot training loss and test accuracy curves"]
          },
          {
            title: "FastAPI Model Prediction API",
            summary: "Package model run workflows as request endpoints accepting JSON data payloads.",
            tech: ["Python", "FastAPI", "scikit-learn", "Docker"],
            deliverables: ["Setup API endpoints processing inputs", "Verify data payload schemas using Pydantic", "Expose prediction probabilities and metrics"]
          },
          {
            title: "Customer Segmenter",
            summary: "Group dataset columns using clustering routines to isolate audience behaviors.",
            tech: ["Python", "scikit-learn", "Matplotlib"],
            deliverables: ["Scale feature columns to zero-mean metrics", "Compute optimal cluster counts using elbow checks", "Visualize groups in dimensions plots"]
          },
          {
            title: "Reinforcement Q-Learning Board",
            summary: "Train decision agents navigation grids utilizing Q-matrix memory rewards.",
            tech: ["Python", "NumPy"],
            deliverables: ["Setup reward maps for coordinate paths", "Write exploration-exploitation decision logic", "Plot agent success rates across training trials"]
          },
          {
            title: "BERT Text Classifier",
            summary: "Fine-tune pretrained transformers classifying message sentiments.",
            tech: ["Python", "Transformers", "PyTorch"],
            deliverables: ["Tokenize message texts safely", "Load transformer weights for classifications", "Verify model results using F1-score averages"]
          },
          {
            title: "PCA Dim Reducer",
            summary: "Reduce high-dimension dataset features to principal columns while preserving variance.",
            tech: ["Python", "NumPy", "Pandas"],
            deliverables: ["Calculate data covariance matrices", "Extract eigenvectors for variance scales", "Project original features onto main dimensions"]
          },
          {
            title: "Image Edge Scanner",
            summary: "Apply convolution matrices extracting edges from raw photos.",
            tech: ["Python", "NumPy", "Matplotlib"],
            deliverables: ["Load images into matrix arrays", "Apply custom filtering kernels (Sobel/Laplacian)", "Plot output photo pixel highlights"]
          },
          {
            title: "Neural Net from Scratch",
            summary: "Build basic dense neural layers with backward propagation using raw math modules.",
            tech: ["Python", "NumPy"],
            deliverables: ["Write forward activation functions", "Implement backward weight adjustment layers", "Train model to fit logical operations"]
          },
          {
            title: "Feature Store Client",
            summary: "Create a feature caching client that stores and updates pre-calculated columns.",
            tech: ["Python", "Pandas", "Redis"],
            deliverables: ["Write data pipeline aggregation scripts", "Cache output features inside Redis records", "Expose client queries to fetch target features"]
          }
        ];
        const tmpl = aimlTemplates[i % aimlTemplates.length];
        newProj = {
          id: `proj-ai-gen-${idx}`,
          trackId,
          difficulty,
          phaseId,
          title: `${tmpl.title} ${Math.floor(idx/10) || ""}`,
          summary: tmpl.summary,
          tech: tmpl.tech,
          deliverables: tmpl.deliverables,
          milestone
        };
      } else if (trackId === "cybersecurity") {
        const cyberTemplates = [
          {
            title: "Network Port Scanner",
            summary: "Build an active socket client probing host port ranges for connections.",
            tech: ["Python", "socket"],
            deliverables: ["Connect to host port arrays with timeouts", "Identify active services on open nodes", "Format scan results inside JSON outputs"]
          },
          {
            title: "SQL Injection Lab",
            summary: "Demonstrate SQL validation flaws using localized sandbox data pools.",
            tech: ["Python", "SQLite3", "HTML5"],
            deliverables: ["Build query fields susceptible to injection hacks", "Demonstrate raw data leaks via query parameters", "Remediate SQL queries using bind inputs"]
          },
          {
            title: "JWT Security Audit Engine",
            summary: "Create a token audit script verifying secret strengths and signature protocols.",
            tech: ["JavaScript", "Node.js", "crypto"],
            deliverables: ["Parse header keys and payload segments", "Flag insecure algorithms like 'none' signatures", "Test key strengths with dict-word checks"]
          },
          {
            title: "Local Packet Analyzer",
            summary: "Capture and inspect local network packets, parsing protocols, IPs, and port layers.",
            tech: ["Python", "scapy"],
            deliverables: ["Sniff active network sockets on interface drivers", "Parse TCP, UDP, and ICMP header structures", "Export captures inside PCAP logs"]
          },
          {
            title: "Intrusion Audit Alert Log",
            summary: "Write regex parsers scanning access files flagging potential hacking attempts.",
            tech: ["Python", "regex"],
            deliverables: ["Parse access log lines for OWASP payload tags", "Tally requests by IP identifying scan behaviors", "Trigger alerts for anomalous event patterns"]
          },
          {
            title: "Secure File Shredder",
            summary: "Implement file destruction software overwriting sectors with random byte buffers.",
            tech: ["Python", "os"],
            deliverables: ["Overwrite file contents with randomized values", "Truncate and rename files before deletion", "Confirm sectors cannot be read by checkers"]
          },
          {
            title: "DNS Sinkhole Node",
            summary: "Run local DNS resolver nodes blocking domain requests matching threat logs.",
            tech: ["Python", "socket"],
            deliverables: ["Listen for UDP port 53 DNS queries", "Intercept queries and check blacklist files", "Route threat domains to loopback IPs"]
          },
          {
            title: "ARP Spoofing Detector",
            summary: "Identify hardware address modifications by auditing network table state changes.",
            tech: ["Python", "scapy"],
            deliverables: ["Audit local hardware address mapping changes", "Flag MAC anomalies in active network frames", "Alert local terminal users on detected attacks"]
          },
          {
            title: "JWT Token Issuer Service",
            summary: "Design a secure service creating tokens signed using cryptographical keys.",
            tech: ["Node.js", "Express", "crypto"],
            deliverables: ["Setup public/private key file generators", "Sign payloads using RS256 protocols", "Validate token headers during incoming requests"]
          },
          {
            title: "Vulnerability Scanner API",
            summary: "Query public CVE databases compiling vulnerability indexes for software versions.",
            tech: ["Python", "requests"],
            deliverables: ["Accept package name inputs on query endpoints", "Fetch CVE reports from public REST engines", "Synthesize severity alerts inside status sheets"]
          }
        ];
        const tmpl = cyberTemplates[i % cyberTemplates.length];
        newProj = {
          id: `proj-se-gen-${idx}`,
          trackId,
          difficulty,
          phaseId,
          title: `${tmpl.title} ${Math.floor(idx/10) || ""}`,
          summary: tmpl.summary,
          tech: tmpl.tech,
          deliverables: tmpl.deliverables,
          milestone
        };
      }
      pool.push(newProj);
    }
  });
  data.projectsPool.projects = pool;
}

function getDetailedProjectFields(idea) {
  const diff = idea.difficulty || "beginner";
  const track = idea.trackId || "fullstack";

  // 1. Description
  const description = idea.summary;

  // 2. Difficulty Level
  const difficulty = diff.charAt(0).toUpperCase() + diff.slice(1);

  // 3. Required Skills
  const techSkills = {
    "html5": ["Semantic HTML", "DOM Structure", "Accessibility (a11y)"],
    "css3": ["Responsive Layouts", "Flexbox & CSS Grid", "Transitions & Keyframes"],
    "javascript": ["DOM Manipulation", "Event Driven Programming", "ES6+ Syntax", "JSON & Fetch API"],
    "react": ["State Management", "Component Props", "Hooks (useEffect, useState)"],
    "node.js": ["Server-Side Logic", "HTTP Handlers", "File System Operations"],
    "express": ["REST Routing", "Middleware Architecture", "Error Handling"],
    "postgresql": ["Relational Schema Design", "SQL Querying", "Indexes & Joins"],
    "mongodb": ["NoSQL Data Modeling", "Mongoose Schemas", "Aggregation Queries"],
    "python": ["Algorithm Development", "Object-Oriented Python", "Data Handling"],
    "pytorch": ["Neural Network Layers", "Tensor Math", "Model Optimization"],
    "scikit-learn": ["Data Preprocessing", "Feature Scaling", "Model Selection"],
    "pandas": ["DataFrames & Series", "Data Cleaning", "Statistical Summary"],
    "numpy": ["Vectorized Operations", "Matrix Operations"],
    "networking": ["TCP/IP Protocols", "Packet Analysis", "Firewall Rules"],
    "cryptography": ["Hashing & Salting", "Symmetric/Asymmetric Encryption", "SSL/TLS Foundations"]
  };

  const skills = new Set();
  (idea.tech || []).forEach(t => {
    const norm = t.toLowerCase();
    if (techSkills[norm]) {
      techSkills[norm].forEach(s => skills.add(s));
    } else {
      skills.add(t);
    }
  });
  
  if (diff === "beginner") {
    skills.add("Debugging Foundations");
    skills.add("Git & Version Control");
  } else if (diff === "intermediate") {
    skills.add("API Design & Validation");
    skills.add("Data Persistence");
    skills.add("Asynchronous Operations");
  } else {
    skills.add("System Performance & Scaling");
    skills.add("Security Hardening");
    skills.add("Advanced Error Boundaries");
  }
  const requiredSkills = Array.from(skills);

  // 4. Technologies Used
  const techUsed = idea.tech || [];

  // 5. Learning Outcomes
  const outcomes = idea.deliverables || [];

  // 6. Prerequisites
  let prerequisites = "Familiarity with basic development tools and the command line.";
  if (track === "fullstack") {
    if (idea.phaseId === "p0") {
      prerequisites = "Basic computer literacy, familiarity with web browsers, and text editor setup.";
    } else if (idea.phaseId === "p1" || idea.phaseId === "p2") {
      prerequisites = "Foundational HTML structure, CSS rules, and CSS box model concepts.";
    } else if (idea.phaseId === "p3" || idea.phaseId === "p4") {
      prerequisites = "Understanding of HTML/CSS layouts, basic variables, and conditional logic in JavaScript.";
    } else {
      prerequisites = "Proficiency in JavaScript (ES6+), async patterns, and client-server request-response lifecycles.";
    }
  } else if (track === "ai-ml") {
    if (diff === "beginner") {
      prerequisites = "Basic Python programming syntax (loops, lists, dicts) and high school math (matrices).";
    } else if (diff === "intermediate") {
      prerequisites = "Python proficiency, Pandas data manipulation, and basic statistical distributions.";
    } else {
      prerequisites = "Linear algebra, multivariable calculus, and experience building basic predictive models.";
    }
  } else if (track === "cybersecurity") {
    if (diff === "beginner") {
      prerequisites = "Basic networking concepts (TCP/IP), client-server architecture, and terminal navigation.";
    } else if (diff === "intermediate") {
      prerequisites = "Linux command-line familiarity, basic scripting (Bash/Python), and OWASP Top 10 vulnerabilities.";
    } else {
      prerequisites = "Advanced network protocols, basic cryptographic algorithms, and security policies.";
    }
  } else if (track === "fitness") {
    if (diff === "beginner") {
      prerequisites = "Desire to start tracking, base bodyweight training posture.";
    } else if (diff === "intermediate") {
      prerequisites = "Basic tracking habits, familiarity with progressive overload.";
    } else {
      prerequisites = "Consistent training history, advanced nutrition/macro tracking experience.";
    }
  }

  // 7. Estimated Time
  let estimatedTime = "8-15 hours";
  if (diff === "intermediate") {
    estimatedTime = "20-40 hours";
  } else if (diff === "advanced") {
    estimatedTime = "40-80 hours";
  }

  // 8. Recommended Resources
  const matches = [];
  const resourcesPool = data.resources?.resources || [];
  techUsed.forEach(tech => {
    const normalizedTech = tech.toLowerCase();
    resourcesPool.forEach(r => {
      const hasMatch = r.title.toLowerCase().includes(normalizedTech) ||
                       (r.useFor || []).some(uf => uf.toLowerCase().includes(normalizedTech));
      if (hasMatch && !matches.some(m => m.id === r.id)) {
        matches.push(r);
      }
    });
  });
  if (matches.length === 0) {
    const trackResource = resourcesPool.find(r => r.trackId === track);
    if (trackResource) matches.push(trackResource);
  }
  const recommendedResources = matches.slice(0, 3);

  // 9. Portfolio Value
  let portfolioValue = "";
  if (track === "fullstack") {
    if (diff === "beginner") {
      portfolioValue = "Demonstrates semantic HTML, clean layout styling, and core JavaScript logic. Perfect starting point for a personal portfolio.";
    } else if (diff === "intermediate") {
      portfolioValue = "Showcases dynamic client-server communication, database integration, state management, and real-world utility. Excellent candidate for your resume.";
    } else {
      portfolioValue = "Enterprise-ready full stack implementation demonstrating optimized schema scaling, robust authentication, and polished UX. Highly attractive to recruiters.";
    }
  } else if (track === "ai-ml") {
    if (diff === "beginner") {
      portfolioValue = "Proves basic scripting, automated report generation, and data cleaning routines.";
    } else if (diff === "intermediate") {
      portfolioValue = "Demonstrates hands-on dataset model training, parameter tuning, and detailed performance evaluation.";
    } else {
      portfolioValue = "Production-grade ML pipeline showing inference deployment, container packaging, or real-time inference.";
    }
  } else if (track === "cybersecurity") {
    if (diff === "beginner") {
      portfolioValue = "Demonstrates security scripting, packet logging, or configuration validation habits.";
    } else if (diff === "intermediate") {
      portfolioValue = "Proves automated vulnerability detection, packet analysis, or threat detection capabilities.";
    } else {
      portfolioValue = "Enterprise-grade defensive or auditing utility showing secure cryptography, log analysis, or custom testing tools.";
    }
  } else {
    if (diff === "beginner") {
      portfolioValue = "Establishes systematic habits of consistent metric logging.";
    } else if (diff === "intermediate") {
      portfolioValue = "Proves structured tracking of training volumes and performance progress.";
    } else {
      portfolioValue = "Demonstrates high-fidelity data analytics to optimize peak health parameters.";
    }
  }

  // 10. Real-world Applications
  let realWorld = "SaaS utilities, developer tooling, automation tasks.";
  if (track === "fullstack") {
    if (diff === "beginner") {
      realWorld = "SaaS landing pages, portfolio profiles, content-heavy static web pages.";
    } else if (diff === "intermediate") {
      realWorld = "SaaS dashboard frontends, client portals, billing platforms, internal content systems.";
    } else {
      realWorld = "Enterprise ecommerce, live communication hubs, complex multi-tenant platforms.";
    }
  } else if (track === "ai-ml") {
    if (diff === "beginner") {
      realWorld = "Automated data cleanup reporting, simple linear forecast spreadsheets.";
    } else if (diff === "intermediate") {
      realWorld = "Recommendation feeds, credit risk estimation, classification engines.";
    } else {
      realWorld = "Generative search agents, self-learning networks, high-frequency signal processors.";
    }
  } else if (track === "cybersecurity") {
    if (diff === "beginner") {
      realWorld = "Infrastructure configuration checkers, local network audit logs.";
    } else if (diff === "intermediate") {
      realWorld = "Intrusion detection, continuous scanners, automated compliance alerts.";
    } else {
      realWorld = "Zero-trust network architectures, cryptographical signing layers, custom pentesting tools.";
    }
  } else {
    if (diff === "beginner") {
      realWorld = "Daily activity journals, habit reminders.";
    } else if (diff === "intermediate") {
      realWorld = "Calorie trackers, lifting logs.";
    } else {
      realWorld = "Peak athletic planning dashboards, biological sensor feeds.";
    }
  }

  return {
    description,
    difficulty,
    requiredSkills,
    techUsed,
    outcomes,
    prerequisites,
    estimatedTime,
    recommendedResources,
    portfolioValue,
    realWorld
  };
}

function renderProjects(state, stats, phases) {
  const projects = scopedProjects(state, phases);
  const featured = projects[0];
  const track = activeTrack(state);
  
  const activeTrackFilter = ui.ideaTrackFilter || "all";
  const activeDifficultyFilter = ui.ideaDifficultyFilter || "all";
  
  document.querySelector("#pane-projects").innerHTML = `
    <section class="track-scope" style="--track:${escapeHtml(track.color)}">
      <span>${icon("ti-briefcase")} Project space</span>
      <strong>${escapeHtml(track.title)}</strong>
      <small>Projects in this view belong to this track only.</small>
    </section>
    <section class="project-summary">
      <article class="panel stat-panel"><span>${icon("ti-briefcase")} Projects tracked</span><strong>${stats.trackedProjects}</strong><small>${stats.totalProjectsBuilt} marked complete</small></article>
      <article class="panel stat-panel"><span>${icon("ti-world")} Live proof</span><strong>${stats.deployments}</strong><small>${stats.repos} GitHub repos linked</small></article>
      <article class="panel stat-panel"><span>${icon("ti-chart-bar")} Average score</span><strong>${stats.averageProjectScore}%</strong><small>problem, UI, code, deploy, README</small></article>
    </section>
    ${featured ? `<section class="panel featured-project">
      <div class="section-head">
        <div><p class="eyebrow">Featured proof</p><h2>${escapeHtml(featured.title)}</h2></div>
        <span class="count-pill">${projectScore(featured)}% complete</span>
      </div>
      <p>${escapeHtml(featured.notes || "Add the problem, decisions, screenshots, repo, and deployment link to turn this into portfolio proof.")}</p>
      <div class="phase-meta">${(featured.tech || []).map((item) => chip(item)).join("") || chip("Add tech stack")}</div>
    </section>` : ""}
    <section class="panel">
      <div class="section-head">
        <div>
          <p class="eyebrow">Portfolio</p>
          <h2>Project Tracker</h2>
        </div>
        ${button({ label: "Add project", iconName: "ti-plus", variant: "primary", attrs: "data-add-project" })}
      </div>
      <div class="project-grid">
        ${projects.length ? projects.map((project) => projectCard(project, phases)).join("") : emptyState("ti-briefcase", "No projects in this track", "Start with a tiny proof project, then evolve it only when the current version works.")}
      </div>
    </section>
    <section class="panel">
      <div class="section-head">
        <div>
          <p class="eyebrow">Mastery Library</p>
          <h2>Curated Project Ideas Explorer (100 Projects Per Path)</h2>
        </div>
      </div>
      <p class="panel-copy">Explore 100 structured project challenges mapped directly to your active track phases. Click "Add to Tracker" to instantly import a project into your portfolio tracker. (Pool size: ${data.projectsPool?.projects?.length || 0}, Active Track ID: ${track.id})</p>
      
      <div class="library-layout">
        <aside class="library-sidebar">
          <div class="filter-group">
            <h4>Paths</h4>
            <div class="filter-toggles">
              <button class="filter-toggle ${activeTrackFilter === "all" ? "is-active" : ""}" data-track-toggle="all">
                ${icon("ti-folders")} <span>All Paths</span>
              </button>
              <button class="filter-toggle ${activeTrackFilter === "fullstack" ? "is-active" : ""}" data-track-toggle="fullstack">
                ${icon("ti-brand-html5")} <span>Full Stack</span>
              </button>
              <button class="filter-toggle ${activeTrackFilter === "ai-ml" ? "is-active" : ""}" data-track-toggle="ai-ml">
                ${icon("ti-brain")} <span>AI / ML</span>
              </button>
              <button class="filter-toggle ${activeTrackFilter === "cybersecurity" ? "is-active" : ""}" data-track-toggle="cybersecurity">
                ${icon("ti-shield-lock")} <span>Cybersecurity</span>
              </button>
              <button class="filter-toggle ${activeTrackFilter === "fitness" ? "is-active" : ""}" data-track-toggle="fitness">
                ${icon("ti-heart")} <span>Fitness</span>
              </button>
            </div>
          </div>
          
          <div class="filter-group">
            <h4>Difficulty</h4>
            <div class="filter-toggles">
              <button class="filter-toggle ${activeDifficultyFilter === "all" ? "is-active" : ""}" data-difficulty-toggle="all">
                ${icon("ti-list")} <span>Any Difficulty</span>
              </button>
              <button class="filter-toggle ${activeDifficultyFilter === "beginner" ? "is-active" : ""}" data-difficulty-toggle="beginner">
                ${icon("ti-star")} <span>Beginner</span>
              </button>
              <button class="filter-toggle ${activeDifficultyFilter === "intermediate" ? "is-active" : ""}" data-difficulty-toggle="intermediate">
                ${icon("ti-star-half")} <span>Intermediate</span>
              </button>
              <button class="filter-toggle ${activeDifficultyFilter === "advanced" ? "is-active" : ""}" data-difficulty-toggle="advanced">
                ${icon("ti-star-filled")} <span>Advanced</span>
              </button>
            </div>
          </div>
        </aside>
        
        <div class="library-content">
          <div class="project-ideas-list" style="display: flex; flex-direction: column; gap: 16px;">
            ${renderProjectIdeas(state, track.id)}
          </div>
        </div>
      </div>
    </section>
  `;
}

function renderProjectIdeas(state, trackId) {
  const pool = data.projectsPool?.projects || [];
  const activeDifficulty = ui.ideaDifficultyFilter || "all";
  const activeTrack = ui.ideaTrackFilter || "all";
  
  const trackPool = pool.filter((item) => {
    const matchesDifficulty = (activeDifficulty === "all" || item.difficulty === activeDifficulty);
    const matchesTrack = (activeTrack === "all" || item.trackId === activeTrack);
    return matchesDifficulty && matchesTrack;
  });
  
  if (!trackPool.length) {
    return emptyState("ti-briefcase", "No project ideas found", "Try selecting another difficulty filter or track.");
  }
  
  return trackPool.map((idea) => {
    const alreadyTracked = state.projects.some((p) => p.title === idea.title);
    const fields = getDetailedProjectFields(idea);
    const difficultyColor = idea.difficulty === "advanced" ? "#a78bfa" : idea.difficulty === "intermediate" ? "#f5b84b" : "#5b8fff";
    
    return `
      <details class="project-idea-card" data-project-id="${escapeHtml(idea.id)}" style="--phase: ${escapeHtml(difficultyColor)};">
        <summary class="project-idea-summary">
          <div class="project-idea-header">
            <div class="project-idea-title-block">
              <h4 class="project-idea-title">${escapeHtml(idea.title)}</h4>
              <span class="project-idea-milestone">${escapeHtml(idea.milestone)}</span>
            </div>
            <div class="project-idea-badges">
              <span class="chip track-chip ${escapeHtml(idea.trackId)}">${escapeHtml(trackById(idea.trackId).shortTitle || idea.trackId)}</span>
              <span class="chip difficulty-chip ${escapeHtml(idea.difficulty)}">${escapeHtml(fields.difficulty)}</span>
              <span class="accordion-arrow">${icon("ti-chevron-down")}</span>
            </div>
          </div>
          <p class="project-idea-short">${escapeHtml(idea.summary)}</p>
          <div class="project-idea-tech">
            ${(idea.tech || []).map((t) => chip(t)).join("")}
          </div>
        </summary>
        
        <div class="project-idea-body">
          <div class="project-details-grid">
            <div class="details-section description">
              <strong>Description</strong>
              <p>${escapeHtml(fields.description)}</p>
            </div>
            
            <div class="details-section specs">
              <div class="spec-grid">
                <div class="spec-item">
                  <span>Estimated Time:</span>
                  <strong>${escapeHtml(fields.estimatedTime)}</strong>
                </div>
                <div class="spec-item">
                  <span>Difficulty:</span>
                  <strong>${escapeHtml(fields.difficulty)}</strong>
                </div>
                <div class="spec-item prereq">
                  <span>Prerequisites:</span>
                  <p class="prereq-text">${escapeHtml(fields.prerequisites)}</p>
                </div>
              </div>
            </div>
            
            <div class="details-section skills">
              <strong>Required Skills</strong>
              <div class="skills-list">
                ${fields.requiredSkills.map(s => `<span class="skill-pill">${escapeHtml(s)}</span>`).join("")}
              </div>
            </div>
            
            <div class="details-section outcomes">
              <strong>Learning Outcomes</strong>
              <ul class="outcomes-list">
                ${fields.outcomes.map(o => `<li>${escapeHtml(o)}</li>`).join("")}
              </ul>
            </div>
            
            <div class="details-section value">
              <strong>Recruiter & Portfolio Value</strong>
              <p>${escapeHtml(fields.portfolioValue)}</p>
            </div>
            
            <div class="details-section app">
              <strong>Real-world Application</strong>
              <p>${escapeHtml(fields.realWorld)}</p>
            </div>
            
            <div class="details-section resources">
              <strong>Recommended Resources</strong>
              <div class="resources-links">
                ${fields.recommendedResources.map(r => `
                  <a href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer" class="resource-link-btn">
                    ${icon("ti-bookmark")}
                    <div class="resource-link-info">
                      <span class="resource-link-title">${escapeHtml(r.title)}</span>
                      <small class="resource-link-why">${escapeHtml(r.why)}</small>
                    </div>
                  </a>
                `).join("")}
              </div>
            </div>
          </div>
          
          <div class="action-row" style="margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--border);">
            ${alreadyTracked 
              ? `<button class="btn ghost" type="button" disabled style="width: 100%; justify-content: center;">${icon("ti-check")}<span>Imported to Tracker</span></button>` 
              : `<button class="btn primary" type="button" data-import-project="${escapeHtml(idea.id)}" style="width: 100%; justify-content: center;">${icon("ti-plus")}<span>Add to Tracker</span></button>`
            }
          </div>
        </div>
      </details>
    `;
  }).join("");
}

function projectCard(project, phases) {
  const phase = phases.find((item) => item.id === project.phaseId);
  const score = projectScore(project);
  const stage = project.stage || project.status || "tiny";
  const stages = ["tiny", "working", "deployable", "portfolio-ready", "production-quality"];
  return `
    <article class="project-card ${score >= 80 ? "is-strong" : ""}" data-project-id="${escapeHtml(project.id)}">
      <div class="section-head compact">
        <div>
          <input class="ghost-input project-title" data-project-field="title" value="${escapeHtml(project.title)}" aria-label="Project title">
          <p class="tiny">${escapeHtml(phase?.title || "Portfolio")} - ${escapeHtml(projectStageLabel(stage))}</p>
        </div>
        <span class="score-ring" style="--score:${score}%">${score}</span>
      </div>
      <div class="stage-rail" aria-label="Project evolution">
        ${stages.map((item) => `<span class="${item === stage ? "is-active" : ""}">${escapeHtml(projectStageLabel(item))}</span>`).join("")}
      </div>
      <div class="form-grid">
        <select data-project-field="stage" aria-label="Project stage">
          ${stages.map((value) => `<option value="${value}" ${stage === value ? "selected" : ""}>${projectStageLabel(value)}</option>`).join("")}
        </select>
        ${phaseSelect(phases, "phaseId", project.phaseId, "data-project-field='phaseId'")}
        <input data-project-field="repoUrl" value="${escapeHtml(project.repoUrl)}" placeholder="GitHub repo URL" aria-label="GitHub repo URL">
        <input data-project-field="liveUrl" value="${escapeHtml(project.liveUrl)}" placeholder="Live deployment URL" aria-label="Live deployment URL">
        <input data-project-field="screenshotsText" value="${escapeHtml((project.screenshots || []).join(", "))}" placeholder="Screenshot URLs, comma separated" aria-label="Project screenshots">
        <input data-project-field="techText" value="${escapeHtml((project.tech || []).join(", "))}" placeholder="Tech tags, comma separated" aria-label="Project technologies">
      </div>
      <textarea data-project-field="notes" aria-label="Project notes" placeholder="Problem, decisions, bugs, tradeoffs...">${escapeHtml(project.notes)}</textarea>
      <div class="phase-meta tech-stack">
        ${(project.tech || []).map((item) => chip(item)).join("") || chip("Add stack")}
        ${project.repoUrl ? chip("Repo linked") : chip("Repo missing")}
        ${project.liveUrl ? chip("Live") : chip("Not deployed")}
      </div>
      <div class="score-grid">
        ${["problem", "ui", "code", "deployment", "readme"].map((key) => `
          <label>
            <span>${escapeHtml(titleCase(key))}</span>
            <input type="range" min="0" max="5" value="${Number(project.score?.[key]) || 0}" data-project-score="${key}">
          </label>
        `).join("")}
      </div>
      <div class="gallery">
        ${(project.screenshots || []).filter(Boolean).slice(0, 3).map((url) => `<img src="${escapeHtml(url)}" alt="${escapeHtml(project.title)} screenshot" loading="lazy">`).join("")}
      </div>
      <div class="action-row">
        ${project.repoUrl ? `<a class="btn" href="${escapeHtml(project.repoUrl)}" target="_blank" rel="noopener noreferrer">${icon("ti-brand-github")}<span>Repo</span></a>` : ""}
        ${project.liveUrl ? `<a class="btn" href="${escapeHtml(project.liveUrl)}" target="_blank" rel="noopener noreferrer">${icon("ti-world")}<span>Live</span></a>` : ""}
        ${button({ label: "Delete", iconName: "ti-trash", variant: "danger", attrs: `data-delete-project="${escapeHtml(project.id)}"` })}
      </div>
    </article>
  `;
}

function renderAnalytics(state, stats) {
  const phases = phasesForTrack(allPhases(), state);
  const sessions = scopedSessions(state, phases);
  const weekly = seriesByWeek(sessions);
  const monthly = seriesByMonth(sessions);
  const heat = heatmapDays(sessions);
  const earned = achievementsEarned(data.achievements, stats);
  const fitnessMinutes = (state.fitnessLogs || []).reduce((sum, log) => sum + (Number(log.minutes) || 0), 0);
  const track = activeTrack(state);

  document.querySelector("#pane-analytics").innerHTML = `
    <section class="track-scope" style="--track:${escapeHtml(track.color)}">
      <span>${icon("ti-chart-line")} Analytics scope</span>
      <strong>${escapeHtml(track.title)}</strong>
      <small>Progress, study time, projects, and milestones are calculated inside this track.</small>
    </section>
    <section class="stats-grid">
      ${statCard("Roadmap", `${stats.roadmapPercent}%`, `${stats.completed}/${stats.totalPhases} phases`, "ti-map")}
      ${statCard("Study hours", `${stats.sessionsHours}h`, `${stats.monthlyMinutes} minutes this month`, "ti-clock")}
      ${statCard("Projects built", stats.totalProjectsBuilt, `${stats.trackedProjects} tracked`, "ti-briefcase")}
      ${statCard("APIs used", stats.apisUsed, `${stats.commitsMade} commits logged`, "ti-api")}
      ${statCard("Completion", stats.estimatedCompletionDate, `${stats.estimatedWeeks} weeks`, "ti-calendar-check")}
      ${statCard("Score", `${stats.averageProjectScore}%`, "average project completion", "ti-chart-bar")}
      ${statCard("Fitness", `${state.fitnessLogs.length}`, `${fitnessMinutes} minutes logged`, "ti-heart")}
    </section>
    <section class="layout-2">
      <article class="panel">
        <div class="section-head"><div><p class="eyebrow">Weekly</p><h2>Study Minutes</h2></div></div>
        ${sessions.length ? barChart(weekly) : emptyState("ti-clock", "No study sessions in this track", "Start one focus block from Today or Planner.")}
      </article>
      <article class="panel">
        <div class="section-head"><div><p class="eyebrow">Monthly</p><h2>Study Minutes</h2></div></div>
        ${sessions.length ? barChart(monthly) : emptyState("ti-chart-line", "No trend yet", "A few logged sessions will turn this into a useful rhythm check.")}
      </article>
    </section>
    <section class="panel">
      <div class="section-head"><div><p class="eyebrow">History</p><h2>Progress Heatmap</h2></div><span class="count-pill">${stats.streak} day streak</span></div>
      ${renderHeatmap(heat)}
    </section>
    <section class="panel">
      <div class="section-head"><div><p class="eyebrow">Milestones</p><h2>Proof Markers</h2></div><span class="count-pill">${earned.length}/${data.achievements.length}</span></div>
      <div class="achievement-grid">
        ${data.achievements.map((achievement) => {
          const on = earned.some((item) => item.id === achievement.id);
          return `<article class="achievement ${on ? "is-on" : ""}">${icon(on ? "ti-circle-check" : "ti-circle")}<strong>${escapeHtml(achievement.title)}</strong><span>${escapeHtml(achievement.description)}</span></article>`;
        }).join("")}
      </div>
    </section>
  `;
}

function renderGraph(state, stats, phases) {
  const graph = buildProgressionGraph(state, stats, phases);
  const track = activeTrack(state);
  const filterOptions = [
    ["all", "All Nodes"],
    ["learning", "Learning Nodes"],
    ["projects", "Projects"],
    ["completed", "Completed"],
    ["available", "Available Next"]
  ];
  const filter = filterOptions.some(([value]) => value === ui.graphFilter) ? ui.graphFilter : "all";
  const visibleItems = graph.items.filter((item) => graphFilterMatches(item, filter));
  const visibleKeys = new Set(visibleItems.map((item) => item.key));
  const visibleEdges = graph.edges.filter((edge) => visibleKeys.has(edge.from) && visibleKeys.has(edge.to));
  const selectedItem = visibleItems.find((item) => item.key === ui.graphSelectedId)
    || visibleItems.find((item) => item.recommended)
    || visibleItems[0]
    || graph.recommendedItem
    || graph.items[0];
  ui.graphSelectedId = selectedItem?.key || "";
  const zoom = Math.min(1.25, Math.max(.75, ui.graphZoom || 1));
  const scaledWidth = Math.ceil(graph.width * zoom);
  const scaledHeight = Math.ceil(graph.height * zoom);

  document.querySelector("#pane-graph").innerHTML = `
    <section class="track-scope" style="--track:${escapeHtml(track.color)}">
      <span>${icon("ti-git-branch")} Graph scope</span>
      <strong>${escapeHtml(track.title)}</strong>
      <small>Each roadmap is rendered as its own progression map. Nothing is merged across tracks.</small>
    </section>

    <section class="graph-insights" aria-label="Graph insights">
      ${statCard("Current Stage", graph.currentPhase?.title || "Start", graph.currentPhase?.level || "Roadmap position", "ti-map")}
      ${statCard("Completion", `${stats.roadmapPercent}%`, `${stats.completed}/${stats.totalPhases} phases`, "ti-chart-line")}
      ${statCard("Nodes Completed", graph.completedNodes, `${graph.remainingMilestones} milestones remaining`, "ti-circle-check")}
      ${statCard("Suggested Next", graph.recommendedPhase?.title || "Review roadmap", graph.recommendedPhase?.difficulty || "available", "ti-arrow-right")}
    </section>

    ${graph.isEmptyProgress ? `
      <section class="panel graph-start-note">
        <div>
          <p class="eyebrow">Start here</p>
          <h2>${escapeHtml(graph.recommendedPhase?.title || phases[0]?.title || "First phase")}</h2>
        </div>
        <p class="panel-copy">No progress is recorded in this roadmap yet. The first available node is highlighted so the graph immediately answers what to learn next.</p>
      </section>
    ` : ""}

    <section class="panel graph-panel">
      <div class="section-head">
        <div>
          <p class="eyebrow">Progression map</p>
          <h2>${escapeHtml(track.shortTitle || track.title)} Roadmap Graph</h2>
        </div>
        <div class="toolbar graph-toolbar" aria-label="Graph controls">
          ${select("graphTrackSelect", activeTrackId(state), data.tracks.map((item) => [item.track.id, item.track.shortTitle || item.track.title]))}
          <button class="btn ghost compact-btn" type="button" data-graph-zoom="out" aria-label="Zoom graph out">${icon("ti-minus")}<span>Zoom</span></button>
          <button class="btn ghost compact-btn" type="button" data-graph-zoom="reset" aria-label="Reset graph zoom"><span>${Math.round(zoom * 100)}%</span></button>
          <button class="btn ghost compact-btn" type="button" data-graph-zoom="in" aria-label="Zoom graph in">${icon("ti-plus")}<span>Zoom</span></button>
          <button class="btn ghost compact-btn" type="button" data-graph-center aria-label="Center selected graph node">${icon("ti-refresh")}<span>Center</span></button>
        </div>
      </div>
      <div class="graph-filter-row" role="toolbar" aria-label="Graph filters">
        ${filterOptions.map(([value, label]) => `
          <button class="filter-chip ${filter === value ? "is-active" : ""}" type="button" data-graph-filter="${escapeHtml(value)}" aria-pressed="${filter === value}">${escapeHtml(label)}</button>
        `).join("")}
      </div>
      <div class="graph-shell">
        <div class="graph-canvas" role="group" aria-label="${escapeHtml(track.title)} roadmap progression graph. Use Tab to reach nodes, arrow keys to move between nodes, and Enter to select." aria-describedby="graphHelp" tabindex="0">
          <p class="sr-only" id="graphHelp">The graph is a progression map. Completed nodes, available nodes, in progress nodes, locked nodes, projects, and specializations use different subtle styles.</p>
          ${visibleItems.length ? `
            <div class="graph-stage-shell" style="width:${scaledWidth}px;height:${scaledHeight}px">
              <div class="graph-stage" style="width:${graph.width}px;height:${graph.height}px;transform:scale(${zoom});">
                ${graph.bands.map((band) => `
                  <div class="graph-band ${band.kind === "project" ? "is-project" : ""}" style="top:${band.top}px;height:${band.height}px;width:${graph.width - 32}px">
                    <span>${escapeHtml(band.title)}</span>
                  </div>
                `).join("")}
                <svg viewBox="0 0 ${graph.width} ${graph.height}" aria-hidden="true">
                  ${visibleEdges.map((edge) => `
                    <path class="graph-edge ${escapeHtml(edge.kind)}" d="${escapeHtml(edge.path)}"></path>
                  `).join("")}
                </svg>
                ${visibleItems.map((item) => graphNodeButton(item, selectedItem)).join("")}
              </div>
            </div>
          ` : emptyState("ti-git-branch", "No nodes match this filter", "Switch back to All Nodes or Available Next to continue reading the roadmap.")}
        </div>
        ${renderGraphInspector(selectedItem, graph, state, phases)}
      </div>
    </section>
  `;
}

function buildProgressionGraph(state, stats, phases) {
  const groups = groupsForPhases(phases);
  const phaseMap = new Map(phases.map((phase) => [phase.id, phase]));
  const levels = computePhaseLevels(phases);
  const groupIndex = new Map(groups.map((group, index) => [group.id, index]));
  const done = new Set(state.donePhases);
  const states = new Map();
  phases.forEach((phase) => {
    const localDependencies = (phase.dependencies || []).filter((id) => phaseMap.has(id));
    const locked = localDependencies.some((id) => !done.has(id));
    const readiness = phaseReadiness(phase, state);
    states.set(phase.id, {
      done: done.has(phase.id),
      locked,
      readiness,
      available: !done.has(phase.id) && !locked,
      inProgress: !done.has(phase.id) && !locked && readiness > 0
    });
  });
  const recommendedPhase = phases.find((phase) => states.get(phase.id)?.available)
    || phases.find((phase) => !done.has(phase.id))
    || phases.at(-1);
  const currentPhase = phases.find((phase) => phase.id === state.activePhase)
    || phases.find((phase) => phase.id === state.resume.phaseId)
    || recommendedPhase
    || phases[0];

  const cellCounts = new Map();
  phases.forEach((phase) => {
    const key = `${levels.get(phase.id) || 0}:${phase.groupId}`;
    cellCounts.set(key, (cellCounts.get(key) || 0) + 1);
  });
  const laneStacks = groups.map((group) => {
    const stacks = [...cellCounts.entries()]
      .filter(([key]) => key.endsWith(`:${group.id}`))
      .map(([, count]) => count);
    return Math.max(1, ...stacks);
  });
  const constants = {
    left: 72,
    top: 78,
    columnGap: 246,
    laneBase: 126,
    stackGap: 86,
    phaseWidth: 194,
    phaseHeight: 78,
    projectWidth: 176,
    projectHeight: 72
  };
  const laneTops = [];
  const laneHeights = [];
  let cursorY = constants.top;
  groups.forEach((group, index) => {
    const height = Math.max(constants.laneBase, laneStacks[index] * constants.stackGap + 42);
    laneTops[index] = cursorY;
    laneHeights[index] = height;
    cursorY += height;
  });

  const slots = new Map();
  const phaseItems = phases.map((phase) => {
    const level = levels.get(phase.id) || 0;
    const lane = groupIndex.get(phase.groupId) ?? 0;
    const key = `${level}:${phase.groupId}`;
    const slot = slots.get(key) || 0;
    slots.set(key, slot + 1);
    const stateInfo = states.get(phase.id);
    const tier = phaseTier(phase);
    const status = graphPhaseStatus(stateInfo);
    return {
      key: `phase:${phase.id}`,
      id: phase.id,
      phaseId: phase.id,
      kind: "phase",
      tier,
      status,
      phase,
      label: phase.title,
      meta: phase.level || phase.year || phase.difficulty,
      topics: phase.technologies || [],
      iconName: phase.icon || "ti-map",
      color: phase.color || trackById(phase.trackId).color || "#5b8fff",
      x: constants.left + level * constants.columnGap,
      y: laneTops[lane] + slot * constants.stackGap,
      width: constants.phaseWidth,
      height: constants.phaseHeight,
      done: stateInfo.done,
      locked: stateInfo.locked,
      available: stateInfo.available,
      inProgress: stateInfo.inProgress,
      recommended: phase.id === recommendedPhase?.id,
      current: phase.id === currentPhase?.id,
      completion: stateInfo.readiness
    };
  });

  const phaseItemsById = new Map(phaseItems.map((item) => [item.id, item]));
  const maxLevel = Math.max(...phaseItems.map((item) => levels.get(item.id) || 0), 0);
  const projects = scopedProjects(state, phases)
    .slice()
    .sort((a, b) => (phases.findIndex((phase) => phase.id === a.phaseId) - phases.findIndex((phase) => phase.id === b.phaseId)) || String(a.createdAt).localeCompare(String(b.createdAt)));
  const projectSlotCounts = new Map();
  projects.forEach((project) => {
    const level = levels.get(project.phaseId) ?? maxLevel;
    projectSlotCounts.set(level, (projectSlotCounts.get(level) || 0) + 1);
  });
  const projectBaseTop = cursorY + (projects.length ? 28 : 0);
  const projectLaneHeight = projects.length ? Math.max(112, Math.max(...projectSlotCounts.values(), 1) * constants.stackGap + 44) : 0;
  const projectSlots = new Map();
  const projectItems = projects.map((project) => {
    const level = levels.get(project.phaseId) ?? maxLevel;
    const slot = projectSlots.get(level) || 0;
    projectSlots.set(level, slot + 1);
    const score = projectScore(project);
    const stage = project.stage || project.status || "tiny";
    const complete = score >= 80 || ["portfolio-ready", "production-quality"].includes(stage);
    return {
      key: `project:${project.id}`,
      id: project.id,
      phaseId: project.phaseId,
      kind: "project",
      tier: "project",
      status: complete ? "completed" : stage === "tiny" ? "available" : "in-progress",
      project,
      label: project.title,
      meta: projectStageLabel(stage),
      topics: project.tech || [],
      iconName: "ti-briefcase",
      color: trackById(project.trackId || activeTrackId(state)).color || "#5b8fff",
      x: constants.left + level * constants.columnGap + 16,
      y: projectBaseTop + slot * constants.stackGap,
      width: constants.projectWidth,
      height: constants.projectHeight,
      done: complete,
      locked: false,
      available: !complete,
      inProgress: !complete && stage !== "tiny",
      recommended: false,
      current: project.phaseId === currentPhase?.id,
      completion: score
    };
  });

  const items = [...phaseItems, ...projectItems];
  const edges = phases.flatMap((phase) => {
    const to = phaseItemsById.get(phase.id);
    if (!to) return [];
    return (phase.dependencies || []).map((dependency) => {
      const from = phaseItemsById.get(dependency);
      if (!from) return null;
      const complete = from.done && to.done;
      const active = from.done && to.recommended;
      return {
        from: from.key,
        to: to.key,
        kind: complete ? "is-complete" : active ? "is-active" : "is-future",
        path: graphEdgePath(from, to)
      };
    }).filter(Boolean);
  });
  projectItems.forEach((projectItem) => {
    const parent = phaseItemsById.get(projectItem.phaseId);
    if (!parent) return;
    edges.push({
      from: parent.key,
      to: projectItem.key,
      kind: projectItem.done ? "is-complete is-project" : "is-project",
      path: graphEdgePath(parent, projectItem)
    });
  });

  const width = Math.max(980, constants.left * 2 + (maxLevel + 1) * constants.columnGap + constants.phaseWidth);
  const height = Math.max(430, cursorY + projectLaneHeight + 54);
  const bands = groups.map((group, index) => ({
    title: group.title,
    kind: "phase",
    top: laneTops[index] - 30,
    height: laneHeights[index] - 14
  }));
  if (projects.length) {
    bands.push({
      title: "Proof Projects",
      kind: "project",
      top: projectBaseTop - 30,
      height: projectLaneHeight
    });
  }

  const phaseIdsInTrack = new Set(phases.map((phase) => phase.id));
  const isEmptyProgress = !state.donePhases.some((id) => phaseIdsInTrack.has(id))
    && !state.sessions.some((session) => phaseIdsInTrack.has(session.phaseId))
    && !state.tasks.some((task) => task.done && phaseIdsInTrack.has(task.phaseId))
    && !state.projects.some((project) => projectTrackId(project, phases) === activeTrackId(state))
    && !Object.entries(state.phaseProgress || {}).some(([id, checks]) => phaseIdsInTrack.has(id) && Object.values(checks || {}).some(Boolean))
    && !Object.entries(state.notes || {}).some(([id, note]) => phaseIdsInTrack.has(id) && String(note || "").trim());

  return {
    items,
    edges,
    bands,
    width,
    height,
    currentPhase,
    recommendedPhase,
    recommendedItem: phaseItems.find((item) => item.id === recommendedPhase?.id),
    completedNodes: items.filter((item) => item.done).length,
    remainingMilestones: Math.max(0, stats.totalPhases - stats.completed),
    isEmptyProgress
  };
}

function computePhaseLevels(phases) {
  const phaseMap = new Map(phases.map((phase) => [phase.id, phase]));
  const memo = new Map();
  const visiting = new Set();
  function levelFor(id) {
    if (memo.has(id)) return memo.get(id);
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const phase = phaseMap.get(id);
    const dependencies = (phase?.dependencies || []).filter((dependency) => phaseMap.has(dependency));
    const level = dependencies.length ? Math.max(...dependencies.map((dependency) => levelFor(dependency))) + 1 : 0;
    visiting.delete(id);
    memo.set(id, level);
    return level;
  }
  phases.forEach((phase) => levelFor(phase.id));
  return memo;
}

function phaseTier(phase) {
  const tags = new Set(phase.tags || []);
  if (!(phase.dependencies || []).length) return "root";
  if (tags.has("projects") || tags.has("portfolio")) return "project";
  if (phase.difficulty === "advanced") return "specialization";
  return "phase";
}

function graphPhaseStatus(stateInfo) {
  if (stateInfo.done) return "completed";
  if (stateInfo.locked) return "locked";
  if (stateInfo.inProgress) return "in-progress";
  return "available";
}

function graphFilterMatches(item, filter) {
  if (filter === "learning") return item.kind === "phase" && item.tier !== "project";
  if (filter === "projects") return item.kind === "project" || item.tier === "project";
  if (filter === "completed") return item.done;
  if (filter === "available") return item.available || item.recommended;
  return true;
}

function graphEdgePath(from, to) {
  const fromCenterX = from.x + from.width / 2;
  const fromCenterY = from.y + from.height / 2;
  const toCenterX = to.x + to.width / 2;
  const toCenterY = to.y + to.height / 2;
  if (Math.abs(toCenterX - fromCenterX) < 48 || to.kind === "project") {
    const startY = from.y + from.height;
    const endY = to.y;
    const midY = startY + Math.max(24, (endY - startY) / 2);
    return `M ${fromCenterX} ${startY} V ${midY} H ${toCenterX} V ${endY}`;
  }
  const startX = from.x + from.width;
  const startY = fromCenterY;
  const endX = to.x;
  const endY = toCenterY;
  const midX = startX + Math.max(34, (endX - startX) / 2);
  return `M ${startX} ${startY} H ${midX} V ${endY} H ${endX}`;
}

function graphNodeButton(item, selectedItem) {
  const selected = item.key === selectedItem?.key;
  const tabIndexAttr = selected ? "" : 'tabindex="-1"';
  const classes = [
    "graph-node",
    `is-${item.tier}`,
    `is-${item.status}`,
    item.recommended ? "is-recommended" : "",
    item.current ? "is-current" : "",
    selected ? "is-selected" : ""
  ].filter(Boolean).join(" ");
  const topics = (item.topics || []).slice(0, 2);
  const stateLabel = item.recommended ? "Recommended next" : titleCase(item.status);
  return `
    <button class="${classes}" ${tabIndexAttr} style="left:${item.x}px;top:${item.y}px;width:${item.width}px;min-height:${item.height}px;--phase:${escapeHtml(item.color)}" type="button" data-graph-node="${escapeHtml(item.key)}" data-graph-x="${item.x}" data-graph-y="${item.y}" aria-pressed="${selected}" aria-label="${escapeHtml(`${item.label}. ${titleCase(item.tier)} node. ${stateLabel}. ${item.meta || ""}`)}">
      <span class="graph-node-icon">${icon(item.iconName)}</span>
      <span class="graph-node-main">
        <strong>${escapeHtml(item.label)}</strong>
        <span>${escapeHtml(item.meta || stateLabel)}</span>
      </span>
      <small>${escapeHtml(stateLabel)}</small>
      ${topics.length ? `<span class="graph-node-topics">${topics.map((topic) => `<em>${escapeHtml(topic)}</em>`).join("")}</span>` : ""}
    </button>
  `;
}

function renderGraphInspector(item, graph, state, phases) {
  if (!item) {
    return `<aside class="graph-inspector panel">${emptyState("ti-git-branch", "Select a node", "Choose a graph node to inspect prerequisites, projects, and validation proof.")}</aside>`;
  }
  if (item.kind === "project") return renderProjectGraphInspector(item, phases);
  const phase = item.phase;
  const prerequisites = (phase.dependencies || [])
    .map((id) => phases.find((candidate) => candidate.id === id)?.title || id);
  const progress = state.phaseProgress[phase.id] || {};
  return `
    <aside class="graph-inspector panel" aria-live="polite">
      <div class="section-head compact">
        <div>
          <p class="eyebrow">${escapeHtml(titleCase(item.tier))} node</p>
          <h2>${escapeHtml(phase.title)}</h2>
        </div>
        <span class="count-pill">${escapeHtml(item.recommended ? "Recommended" : titleCase(item.status))}</span>
      </div>
      <div class="graph-inspector-meta">
        <span><strong>Difficulty</strong>${escapeHtml(titleCase(phase.difficulty))}</span>
        <span><strong>Hours</strong>${escapeHtml(`${phase.estimatedHours || 0}h`)}</span>
        <span><strong>Phase</strong>${escapeHtml(phase.level || phase.year || "Roadmap")}</span>
      </div>
      <p class="panel-copy">${escapeHtml(phase.beginner || phase.summary)}</p>
      <div class="graph-detail-block">
        <strong>Prerequisites</strong>
        <div class="phase-meta">${prerequisites.length ? prerequisites.map((item) => chip(item)).join("") : chip("None")}</div>
      </div>
      <div class="graph-detail-block">
        <strong>Key skills</strong>
        <div class="phase-meta">${(phase.technologies || []).slice(0, 8).map((item) => chip(item)).join("") || chip("Core practice")}</div>
      </div>
      <div class="graph-detail-block">
        <strong>Recommended resources</strong>
        <div class="graph-resource-list">
          ${(phase.resources || []).slice(0, 3).map((resource) => `
            <a href="${escapeHtml(resource.url || "#")}" target="_blank" rel="noopener noreferrer">
              <span>${escapeHtml(resource.role || "Resource")}</span>
              <strong>${escapeHtml(resource.name || resource.url || "Resource")}</strong>
            </a>
          `).join("") || `<span class="tiny">No curated resource listed yet.</span>`}
        </div>
      </div>
      <div class="graph-detail-block">
        <strong>Projects</strong>
        <ul class="graph-mini-list">
          ${(phase.build || []).slice(0, 4).map((item) => `<li>${escapeHtml(item)}</li>`).join("") || `<li>Add one proof exercise.</li>`}
        </ul>
      </div>
      <div class="graph-detail-block">
        <strong>Validation checklist</strong>
        <div class="graph-checklist">
          ${(phase.validation || []).slice(0, 5).map((item, index) => {
            const key = `validation:${index}`;
            return `<button class="check-row ${progress[key] ? "is-on" : ""}" type="button" data-phase-progress="${escapeHtml(phase.id)}" data-progress-key="${escapeHtml(key)}"><span class="box"></span><span>${escapeHtml(item)}</span></button>`;
          }).join("") || `<p class="tiny">No validation checklist for this node yet.</p>`}
        </div>
      </div>
      <div class="action-row">
        ${button({ label: "Open Roadmap", iconName: "ti-map", variant: "primary", attrs: `data-open-phase="${escapeHtml(phase.id)}" data-tab="roadmap"` })}
        ${button({ label: "Plan Task", iconName: "ti-calendar-plus", attrs: `data-plan-phase="${escapeHtml(phase.id)}"` })}
      </div>
    </aside>
  `;
}

function renderProjectGraphInspector(item, phases) {
  const project = item.project;
  const phase = phases.find((candidate) => candidate.id === project.phaseId);
  const score = projectScore(project);
  return `
    <aside class="graph-inspector panel" aria-live="polite">
      <div class="section-head compact">
        <div>
          <p class="eyebrow">Project node</p>
          <h2>${escapeHtml(project.title)}</h2>
        </div>
        <span class="count-pill">${score}%</span>
      </div>
      <div class="graph-inspector-meta">
        <span><strong>Stage</strong>${escapeHtml(projectStageLabel(project.stage || project.status || "tiny"))}</span>
        <span><strong>Linked phase</strong>${escapeHtml(phase?.title || "Portfolio")}</span>
        <span><strong>Proof</strong>${project.liveUrl ? "Live" : project.repoUrl ? "Repo" : "Draft"}</span>
      </div>
      <p class="panel-copy">${escapeHtml(project.notes || "Use this project node to connect practical proof back to the roadmap phase it supports.")}</p>
      <div class="graph-detail-block">
        <strong>Project type</strong>
        <div class="phase-meta">${chip(projectStageLabel(project.stage || project.status || "tiny"))}${project.repoUrl ? chip("Repo linked") : chip("Repo missing")}${project.liveUrl ? chip("Deployable") : chip("Not deployed")}</div>
      </div>
      <div class="graph-detail-block">
        <strong>Key skills</strong>
        <div class="phase-meta">${(project.tech || []).slice(0, 8).map((item) => chip(item)).join("") || chip("Add stack")}</div>
      </div>
      <div class="graph-detail-block">
        <strong>Validation checklist</strong>
        <ul class="graph-mini-list">
          <li>Problem is clear</li>
          <li>Repository or notes explain decisions</li>
          <li>Deployment path is known or live</li>
          <li>README can support a portfolio review</li>
        </ul>
      </div>
      <div class="action-row">
        ${project.repoUrl ? `<a class="btn" href="${escapeHtml(project.repoUrl)}" target="_blank" rel="noopener noreferrer">${icon("ti-brand-github")}<span>Repo</span></a>` : ""}
        ${project.liveUrl ? `<a class="btn" href="${escapeHtml(project.liveUrl)}" target="_blank" rel="noopener noreferrer">${icon("ti-world")}<span>Live</span></a>` : ""}
        ${button({ label: "Projects", iconName: "ti-briefcase", variant: "primary", attrs: "data-tab='projects'" })}
      </div>
    </aside>
  `;
}

function renderResources(state, stats, phases) {
  const trackId = activeTrackId(state);
  const track = activeTrack(state);
  const snippets = snippetsForTrack(state, phases);
  const trustedResources = (data.resources?.resources || []).filter((resource) => resource.trackId === trackId);
  const debugLogs = scopedDebugLogs(state);
  const conceptLinks = scopedConceptLinks(state);
  const difficultyGroups = ["beginner", "beginner-to-intermediate", "intermediate", "intermediate-to-advanced", "advanced", "beginner-to-advanced"];
  document.querySelector("#pane-resources").innerHTML = `
    <section class="track-scope" style="--track:${escapeHtml(track.color)}">
      <span>${icon("ti-bookmarks")} Resource scope</span>
      <strong>${escapeHtml(track.title)}</strong>
      <small>Only curated sources for this track are shown here.</small>
    </section>
    <section class="layout-2">
      <article class="panel">
        <div class="section-head"><div><p class="eyebrow">Snippets</p><h2>Copyable Examples</h2></div></div>
        <div class="snippet-list">
          ${snippets.length ? snippets.map((snippet, index) => `
            <article class="snippet">
              <details ${index === 0 ? "open" : ""}>
                <summary><strong>${escapeHtml(snippet.title)}</strong><span class="count-pill">${escapeHtml(snippet.language)}</span></summary>
                <pre data-language="${escapeHtml(snippet.language)}"><code>${escapeHtml(snippet.code)}</code></pre>
              </details>
              ${button({ label: "Copy", iconName: "ti-clipboard", attrs: `data-copy-snippet="${escapeHtml(snippet.id)}"` })}
            </article>
          `).join("") : emptyState("ti-bookmarks", "No snippets for this track yet", "Use phase notes for examples, then add only snippets you repeatedly reuse.")}
        </div>
      </article>
      <article class="panel">
        <div class="section-head"><div><p class="eyebrow">Trusted sources</p><h2>Resource Database</h2></div><span class="count-pill">${trustedResources.length} curated</span></div>
        ${trustedResources.length ? difficultyGroups.map((difficulty) => {
          const items = trustedResources.filter((resource) => resource.difficulty === difficulty);
          if (!items.length) return "";
          return `
            <details class="resource-group" open>
              <summary><strong>${escapeHtml(titleCase(difficulty))}</strong><span class="count-pill">${items.length}</span></summary>
              <div class="resource-card-list">${items.map((resource) => resourceCard(resource)).join("")}</div>
            </details>
          `;
        }).join("") : emptyState("ti-bookmarks", "No curated sources for this track", "Roadmap phase cards still contain the first resource to use next.")}
      </article>
    </section>
    <section class="layout-2">
      <article class="panel">
        <div class="section-head"><div><p class="eyebrow">Journal</p><h2>Debugging Log</h2></div>${button({ label: "Add log", iconName: "ti-plus", attrs: "data-add-debug-log" })}</div>
        <div class="stack">
          ${debugLogs.length ? debugLogs.map((log) => `
            <article class="journal-entry">
              <input data-debug-field="title" data-debug-id="${escapeHtml(log.id)}" value="${escapeHtml(log.title)}" aria-label="Debug log title">
              <textarea data-debug-field="body" data-debug-id="${escapeHtml(log.id)}" aria-label="Debug log body">${escapeHtml(log.body)}</textarea>
              <small>${escapeHtml(log.createdAt.slice(0, 10))}</small>
            </article>
          `).join("") : emptyState("ti-bug", "No debugging logs for this track", "Write the bug, the error, the fix, and the lesson when it happens.")}
        </div>
      </article>
      <article class="panel">
        <div class="section-head"><div><p class="eyebrow">Retention</p><h2>Concept Links</h2></div></div>
        <div class="stack">
          ${conceptLinks.length ? conceptLinks.slice(0, 6).map((link) => `
            <div class="concept-link"><strong>${escapeHtml(link.from)} -> ${escapeHtml(link.to)}</strong><span>${escapeHtml(link.why)}</span></div>
          `).join("") : emptyState("ti-link", "No concept links yet", "Only add links that explain a useful prerequisite or progression branch.")}
        </div>
      </article>
    </section>
    <section class="layout-3">
      ${trackerPanel("DSA Tracking", "ti-binary-tree", data.systems.dsaTracks, state.dsa, "dsa")}
      ${trackerPanel("Interview Prep", "ti-microphone", data.systems.interviewTracks, state.interview, "interview")}
      ${checklistPanel("Deployment Checklist", "ti-rocket", data.systems.deploymentChecklist, "deployment")}
      ${checklistPanel("LinkedIn/GitHub Profile", "ti-brand-linkedin", data.systems.profileChecklist, "profile")}
    </section>
  `;
}

function resourceCard(resource) {
  const official = ["official", "university", "lab"].includes(resource.trust);
  return `
    <article class="source-card">
      <div>
        <div class="source-card-head">
          <a href="${escapeHtml(resource.url)}" target="_blank" rel="noopener noreferrer"><strong>${escapeHtml(resource.title)}</strong></a>
          ${official ? `<span class="source-badge">${escapeHtml(resource.trust === "lab" ? "Legal lab" : "Official source")}</span>` : ""}
        </div>
        <p>${escapeHtml(resource.why)}</p>
      </div>
      <div class="phase-meta">
        ${chip(resource.trust)}
        ${chip(resource.difficulty)}
        ${resource.estimatedTime ? chip(resource.estimatedTime) : ""}
        ${(resource.useFor || []).slice(0, 3).map((item) => chip(item)).join("")}
      </div>
    </article>
  `;
}

function researchChecklistCopy(item) {
  const copy = {
    "Why this matters": "Name the concrete skill, system behavior, or mistake this clarifies.",
    "Implementation note": "Write the smallest code or workflow change this research suggests.",
    "Architecture consequence": "Record whether this affects data flow, dependencies, deployment, or evaluation.",
    "Debugging reflection": "Capture the failure mode so it can be recognized later.",
    "Next revision date": "Schedule one review only when the idea is likely to decay."
  };
  return copy[item] || "Keep the note tied to a build decision.";
}

function renderResearch(state, stats, phases) {
  const items = scopedResearchItems(state);
  const links = scopedConceptLinks(state);
  const debugLogs = scopedDebugLogs(state);
  const savedCount = items.filter((item) => state.savedResearch.includes(item.id)).length;
  const track = activeTrack(state);
  document.querySelector("#pane-research").innerHTML = `
    <section class="track-scope" style="--track:${escapeHtml(track.color)}">
      <span>${icon("ti-book")} Research scope</span>
      <strong>${escapeHtml(track.title)}</strong>
      <small>Research stays attached to implementation and revision inside this track.</small>
    </section>
    <section class="layout-2">
      <article class="panel">
        <div class="section-head">
          <div><p class="eyebrow">Research system</p><h2>Saved Papers And Concepts</h2></div>
          <span class="count-pill">${savedCount} saved</span>
        </div>
        <p class="panel-copy">Save only what changes understanding. Every item needs a reason, difficulty and concept link.</p>
        <div class="resource-card-list">
          ${items.length ? items.map((item) => {
            const saved = state.savedResearch.includes(item.id);
            return `
              <article class="source-card ${saved ? "is-saved" : ""}">
                <div>
                  <a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer"><strong>${escapeHtml(item.title)}</strong></a>
                  <p>${escapeHtml(item.whyThisMatters)}</p>
                  <small>${escapeHtml(item.citation)}</small>
                </div>
                <div class="phase-meta">
                  ${chip(item.trust)}
                  ${chip(item.difficulty)}
                  ${(item.concepts || []).map((concept) => chip(concept)).join("")}
                </div>
                ${button({ label: saved ? "Saved" : "Save", iconName: "ti-bookmark", attrs: `data-save-research="${escapeHtml(item.id)}"` })}
              </article>
            `;
          }).join("") : emptyState("ti-book", "No research items for this track", "Add research only when it changes what you will implement or revise.")}
        </div>
      </article>
      <article class="panel">
        <div class="section-head"><div><p class="eyebrow">Why this matters</p><h2>Concept Linking</h2></div></div>
        <div class="stack">
          ${links.length ? links.map((link) => `
            <div class="concept-link">
              <strong>${escapeHtml(link.from)} -> ${escapeHtml(link.to)}</strong>
              <span>${escapeHtml(link.why)}</span>
            </div>
          `).join("") : emptyState("ti-link", "No concept links yet", "Keep links sparse: prerequisite flow, progression, or specialization only.")}
        </div>
      </article>
    </section>
    <section class="layout-2">
      <article class="panel">
        <div class="section-head"><div><p class="eyebrow">Implementation notes</p><h2>Architecture And Debug Reflections</h2></div>${button({ label: "Add note", iconName: "ti-plus", attrs: "data-add-debug-log" })}</div>
        <div class="stack">
          ${debugLogs.length ? debugLogs.map((log) => `
            <article class="journal-entry">
              <input data-debug-field="title" data-debug-id="${escapeHtml(log.id)}" value="${escapeHtml(log.title)}" aria-label="Research note title">
              <textarea data-debug-field="body" data-debug-id="${escapeHtml(log.id)}" aria-label="Research note body">${escapeHtml(log.body)}</textarea>
              <small>Revision note - ${escapeHtml(log.createdAt.slice(0, 10))}</small>
            </article>
          `).join("") : emptyState("ti-bug", "No implementation notes", "Capture why a design choice, bug, or paper changes the next build.")}
        </div>
      </article>
      <article class="panel">
        <div class="section-head"><div><p class="eyebrow">Revision tracking</p><h2>Research Checklist</h2></div></div>
        <div class="stack">
          ${["Why this matters", "Implementation note", "Architecture consequence", "Debugging reflection", "Next revision date"].map((item) => `
            <div class="concept-link"><strong>${escapeHtml(item)}</strong><span>${escapeHtml(researchChecklistCopy(item))}</span></div>
          `).join("")}
        </div>
      </article>
    </section>
  `;
}

function renderFitness(state) {
  const logs = state.fitnessLogs || [];
  const recent = logs.slice(-8).reverse();
  const minutes = logs.reduce((sum, log) => sum + (Number(log.minutes) || 0), 0);
  const heat = heatmapDays(logs.map((log) => ({ date: log.date, minutes: Number(log.minutes) || 0 })), 42);
  const latestBodyweight = [...logs].reverse().find((log) => log.bodyweight)?.bodyweight;
  const typeCounts = ["push", "pull", "legs", "cardio", "mobility"].map((type) => [type, logs.filter((log) => log.type === type).length]);

  // Compute 7-day balance scores for Radar Chart
  const nowMs = Date.now();
  const sevenDaysAgoMs = nowMs - 7 * 24 * 60 * 60 * 1000;
  const last7DaysLogs = logs.filter(log => Date.parse(log.date) >= sevenDaysAgoMs);
  const categories = ["push", "pull", "legs", "cardio", "mobility"];
  const weeklyCounts = {};
  categories.forEach(cat => {
    weeklyCounts[cat] = last7DaysLogs.filter(log => log.type === cat).length;
  });
  const weeklyTargets = { push: 2, pull: 2, legs: 2, cardio: 1, mobility: 2 };
  const scores = {};
  categories.forEach(cat => {
    const rawScore = weeklyCounts[cat] / weeklyTargets[cat];
    scores[cat] = Math.min(Math.max(rawScore, 0.1), 1.0);
  });

  function getCoords(index, score) {
    const center = 60;
    const r = 42;
    const angles = [-Math.PI / 2, -Math.PI / 10, (3 * Math.PI) / 10, (7 * Math.PI) / 10, (11 * Math.PI) / 10];
    const angle = angles[index];
    const x = center + r * score * Math.cos(angle);
    const y = center + r * score * Math.sin(angle);
    return [x.toFixed(1), y.toFixed(1)];
  }

  function getLabelCoords(index) {
    const center = 60;
    const r = 54;
    const angles = [-Math.PI / 2, -Math.PI / 10, (3 * Math.PI) / 10, (7 * Math.PI) / 10, (11 * Math.PI) / 10];
    const angle = angles[index];
    const x = center + r * Math.cos(angle);
    const y = center + r * Math.sin(angle);
    return [x.toFixed(1), y.toFixed(1)];
  }

  let gridsSvg = "";
  [0.2, 0.4, 0.6, 0.8, 1.0].forEach(level => {
    const pts = [0, 1, 2, 3, 4].map(idx => getCoords(idx, level).join(",")).join(" ");
    gridsSvg += `<polygon points="${pts}" fill="none" stroke="var(--border-soft)" stroke-width="1" />`;
  });

  let axisSvg = "";
  [0, 1, 2, 3, 4].forEach(idx => {
    const [x, y] = getCoords(idx, 1.0);
    axisSvg += `<line x1="60" y1="60" x2="${x}" y2="${y}" stroke="var(--border-soft)" stroke-dasharray="1 1" stroke-width="1" />`;
  });

  const balancePts = [0, 1, 2, 3, 4].map(idx => getCoords(idx, scores[categories[idx]]).join(",")).join(" ");
  const polygonSvg = `<polygon points="${balancePts}" fill="rgba(245, 184, 75, 0.15)" stroke="var(--amber)" stroke-width="2" style="filter: drop-shadow(0 0 2px rgba(245, 184, 75, 0.3));" />`;

  const labelNames = ["Push", "Pull", "Legs", "Cardio", "Mobility"];
  let labelsSvg = "";
  [0, 1, 2, 3, 4].forEach(idx => {
    const [x, y] = getLabelCoords(idx);
    let anchor = "middle";
    if (idx === 1 || idx === 2) anchor = "start";
    if (idx === 3 || idx === 4) anchor = "end";
    labelsSvg += `<text x="${x}" y="${y}" fill="var(--text-3)" font-size="7.5" font-weight="600" text-anchor="${anchor}" dominant-baseline="middle">${labelNames[idx]} (${weeklyCounts[categories[idx]]})</text>`;
  });

  const radarChartSvg = `
    <svg viewBox="0 0 120 120" class="radar-chart" width="100%" height="100%" style="overflow: visible;">
      ${gridsSvg}
      ${axisSvg}
      ${polygonSvg}
      ${labelsSvg}
    </svg>
  `;

  document.querySelector("#pane-fitness").innerHTML = `
    <section class="layout-2">
      <article class="panel">
        <div class="section-head">
          <div><p class="eyebrow">Consistency</p><h2>Fitness Log</h2></div>
          <span class="count-pill">${logs.length} sessions</span>
        </div>
        <p class="panel-copy" style="margin-bottom: 16px;">Keep this lightweight: log session type, duration, effort level, and key knuckles or progression notes.</p>
        
        <form class="fitness-form-grid" data-fitness-form>
          <div class="form-field-label">Workout Type</div>
          <div class="visual-select-group" role="radiogroup" aria-label="Workout type">
            ${["push", "pull", "legs", "cardio", "mobility"].map((type, idx) => `
              <label class="visual-select-chip">
                <input type="radio" name="type" value="${type}" ${idx === 0 ? "checked" : ""} class="sr-only">
                <span>${titleCase(type)}</span>
              </label>
            `).join("")}
          </div>

          <div class="form-double-col">
            <label class="form-input-wrapper">
              <span class="form-field-label">Duration (Minutes)</span>
              <input name="minutes" type="number" min="5" step="5" value="30" required>
            </label>
            <label class="form-input-wrapper">
              <span class="form-field-label">Bodyweight (kg, optional)</span>
              <input name="bodyweight" type="number" step="0.1" placeholder="e.g. 78.5">
            </label>
          </div>

          <div class="form-field-label" style="margin-top: 6px;">Effort Level</div>
          <div class="visual-select-group" role="radiogroup" aria-label="Effort level">
            ${["easy", "steady", "hard"].map((effort, idx) => `
              <label class="visual-select-chip effort-${effort}">
                <input type="radio" name="effort" value="${effort}" ${idx === 1 ? "checked" : ""} class="sr-only">
                <span>${titleCase(effort)}</span>
              </label>
            `).join("")}
          </div>

          <label class="form-input-wrapper">
            <span class="form-field-label">Sets, Reps, or Load Progression</span>
            <input name="progression" placeholder="e.g. Knuckle plank 60s, 3x8 chin-ups">
          </label>

          <label class="form-input-wrapper">
            <span class="form-field-label">Recovery & Session Notes</span>
            <input name="note" placeholder="e.g. Wrists felt straight, knuckles sore but conditioned">
          </label>

          <button class="btn primary" type="submit" style="margin-top: 4px; border-color: var(--amber); background: var(--amber); color: #09090b; font-weight: 600;">
            ${icon("ti-plus")}<span>Log Session</span>
          </button>
        </form>
      </article>
      
      <article class="panel">
        <div class="section-head">
          <div><p class="eyebrow">Recovery</p><h2>Training Summary</h2></div>
          <span class="count-pill">${minutes} min</span>
        </div>
        <div class="momentum-row">
          <span><strong>${logs.length}</strong> sessions</span>
          <span><strong>${latestBodyweight ? `${escapeHtml(latestBodyweight)} kg` : "No log"}</strong> bodyweight</span>
          <span><strong>${typeCounts.filter(([, count]) => count > 0).length}/5</strong> categories</span>
        </div>
        
        <div class="form-field-label" style="margin: 16px 0 4px;">Weekly Balance (Last 7 Days)</div>
        <div class="radar-container">
          ${radarChartSvg}
        </div>
        
        <div class="form-field-label" style="margin: 16px 0 4px;">Consistency Calendar</div>
        ${renderHeatmap(heat)}
        <div class="phase-meta" style="margin-top: 10px;">${typeCounts.map(([type, count]) => chip(`${titleCase(type)} ${count}`)).join("")}</div>
        <div class="stack" style="margin-top: 12px;">
          ${recent.length ? recent.map((log) => `
            <article class="fitness-row">
              <strong>${escapeHtml(titleCase(log.type))} - ${escapeHtml(log.minutes)} min</strong>
              <span>${escapeHtml(log.effort)} effort${log.bodyweight ? ` - ${escapeHtml(log.bodyweight)} kg` : ""}</span>
              <small>${escapeHtml(log.progression ? `${log.progression} - ` : "")}${escapeHtml(log.note || "No note")} - ${escapeHtml(log.date)}</small>
            </article>
          `).join("") : emptyState("ti-heart", "No workouts logged", "Log one easy session first. Consistency beats heroic starts.")}
        </div>
      </article>
    </section>
  `;
}

function trackerPanel(title, iconName, items, values, namespace) {
  return `
    <article class="panel">
      <div class="section-head compact"><h2>${icon(iconName)} ${escapeHtml(title)}</h2></div>
      <div class="stack">
        ${items.map((item) => {
          const id = slug(item);
          const count = values[id] || 0;
          return `
            <div class="tracker-row">
              <span>${escapeHtml(item)}</span>
              <div>
                <button type="button" data-track-dec="${namespace}:${id}" aria-label="Decrease ${escapeHtml(item)}">${icon("ti-minus")}</button>
                <strong>${count}</strong>
                <button type="button" data-track-inc="${namespace}:${id}" aria-label="Increase ${escapeHtml(item)}">${icon("ti-plus")}</button>
              </div>
            </div>
          `;
        }).join("")}
      </div>
    </article>
  `;
}

function checklistPanel(title, iconName, items, namespace) {
  const state = store.get();
  const checks = state[`${namespace}Checklist`] || {};
  return `
    <article class="panel">
      <div class="section-head compact"><h2>${icon(iconName)} ${escapeHtml(title)}</h2></div>
      <div class="stack">
        ${items.map((item) => {
          const id = slug(item);
          const on = Boolean(checks[id]);
          return `<button class="check-row ${on ? "is-on" : ""}" type="button" data-checklist-toggle="${namespace}:${id}" aria-pressed="${on}"><span class="box"></span><span>${escapeHtml(item)}</span></button>`;
        }).join("")}
      </div>
    </article>
  `;
}

function renderSettings(state, stats, phases) {
  document.querySelector("#pane-settings").innerHTML = `
    <section class="layout-2">
      <article class="panel">
        <div class="section-head"><div><p class="eyebrow">Preferences</p><h2>Study Goals And Appearance</h2></div></div>
        <div class="form-grid">
          <label><span>Name</span><input data-profile-field="name" value="${escapeHtml(state.profile.name)}" placeholder="Your name"></label>
          <label><span>Goal</span><input data-profile-field="goal" value="${escapeHtml(state.profile.goal)}"></label>
          <label><span>Study hours per week</span><input data-profile-field="hoursPerWeek" type="number" min="1" value="${escapeHtml(state.profile.hoursPerWeek)}"></label>
          <label><span>Commits made</span><input data-profile-field="commitsMade" type="number" min="0" value="${escapeHtml(state.profile.commitsMade || 0)}"></label>
          <label><span>APIs used</span><input data-profile-field="apisUsed" type="number" min="0" value="${escapeHtml(state.profile.apisUsed || 0)}"></label>
          <label><span>Theme</span>${select("themeSelect", state.preferences.theme, [["system", "System"], ["dark", "Dark"], ["light", "Light"]])}</label>
          <label><span>Primary track</span>${select("activeTrackSelect", activeTrackId(state), data.tracks.map((track) => [track.track.id, track.track.shortTitle || track.track.title]))}</label>
          <label><span>Complexity mode</span>${select("complexitySelect", state.preferences.complexityMode || "beginner", [["beginner", "Beginner"], ["builder", "Builder"], ["advanced", "Advanced"]])}</label>
          <label class="toggle-row"><input type="checkbox" id="reducedMotionToggle" ${state.preferences.reducedMotion ? "checked" : ""}> <span>Reduced motion accessibility mode</span></label>
        </div>
      </article>
      <article class="panel">
        <div class="section-head"><div><p class="eyebrow">Backup</p><h2>Export And Import</h2></div></div>
        <div class="action-grid">
          ${button({ label: "Export backup", iconName: "ti-download", variant: "primary", attrs: "data-export-backup" })}
          ${button({ label: "Import backup", iconName: "ti-upload", attrs: "data-import-backup" })}
          ${button({ label: "Request notifications", iconName: "ti-bell", attrs: "data-request-notifications" })}
          ${button({ label: "Reset app", iconName: "ti-trash", variant: "danger", attrs: "data-reset-app" })}
        </div>
        <p class="tiny">Cloud sync is isolated behind the storage adapter. Supabase or Firebase can replace the remote adapter without rewriting UI components.</p>
      </article>
    </section>
    <section class="layout-2">
      <article class="panel">
        <div class="section-head"><div><p class="eyebrow">Customize</p><h2>User-created Phase</h2></div></div>
        <form class="task-form" data-custom-phase-form>
          <input name="title" required placeholder="Phase title" aria-label="Custom phase title">
          <input name="technologies" placeholder="Technologies, comma separated" aria-label="Custom phase technologies">
          <select name="difficulty" aria-label="Custom phase difficulty">
            <option value="beginner">Beginner</option>
            <option value="intermediate">Intermediate</option>
            <option value="advanced">Advanced</option>
          </select>
          <button class="btn primary" type="submit">${icon("ti-plus")}<span>Add phase</span></button>
        </form>
        <div class="stack">
          ${state.customPhases.length ? state.customPhases.map((phase) => `<div class="list-row"><span>${escapeHtml(phase.title)}</span><button type="button" data-delete-custom-phase="${escapeHtml(phase.id)}">${icon("ti-trash")}</button></div>`).join("") : emptyState("ti-map-plus", "No custom phases", "Add custom topics or personal project phases here.")}
        </div>
      </article>
      <article class="panel">
        <div class="section-head"><div><p class="eyebrow">Versioning</p><h2>Changelog</h2></div><span class="count-pill">v${escapeHtml(data.changelog.version)}</span></div>
        ${(data.changelog.entries || []).map((entry) => `
          <div class="changelog-entry">
            <strong>${escapeHtml(entry.type)}</strong>
            <ul>${entry.items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
          </div>
        `).join("")}
      </article>
    </section>
  `;
}

function renderCommandPalette(state, phases, stats) {
  const palette = document.querySelector("#commandPalette");
  if (!ui.commandOpen) {
    palette.hidden = true;
    return;
  }
  const commands = getCommands(phases, stats).filter((command) => fuzzyScore(ui.commandQuery, `${command.label} ${command.keywords || ""}`));
  palette.hidden = false;
  palette.innerHTML = `
    <div class="modal-backdrop" data-close-command></div>
    <section class="command-dialog" role="dialog" aria-modal="true" aria-label="Command palette">
      <label class="search command-search" for="commandInput">${icon("ti-command")}<input id="commandInput" value="${escapeHtml(ui.commandQuery)}" placeholder="Search commands, phases, actions..." autocomplete="off"></label>
      <div class="command-list">
        ${commands.length ? commands.slice(0, 12).map((command) => `
          <button type="button" data-command="${escapeHtml(command.id)}">
            ${icon(command.icon)}
            <span><strong>${escapeHtml(command.label)}</strong><small>${escapeHtml(command.hint || "")}</small></span>
          </button>
        `).join("") : emptyState("ti-command", "No command found", "Try roadmap, export, theme, focus, or project.")}
      </div>
    </section>
  `;
  window.requestAnimationFrame(() => document.querySelector("#commandInput")?.focus());
}

function renderFocusOverlay(state, phases) {
  const overlay = document.querySelector("#focusOverlay");
  if (!state.focus.active) {
    overlay.hidden = true;
    return;
  }
  const task = state.tasks.find((item) => item.id === state.focus.taskId);
  const phase = phaseById(state.focus.phaseId || task?.phaseId);
  const progress = state.phaseProgress[phase?.id] || {};
  const buildCount = phase?.build?.length || 0;
  const focusChecks = [...(phase?.build || []), ...(phase?.validation || [])].slice(0, 5);
  overlay.hidden = false;
  overlay.innerHTML = `
    <section class="focus-shell" role="dialog" aria-modal="true" aria-label="Focus mode">
      <div class="focus-top">
        <div>
          <p class="eyebrow">Focus mode</p>
          <h2>${escapeHtml(task?.title || phase?.title || "Single task")}</h2>
        </div>
        <button type="button" class="icon-btn" data-close-focus aria-label="Close focus mode">${icon("ti-x")}</button>
      </div>
      <div class="timer" aria-live="polite">${formatTime(state.focus.secondsLeft)}</div>
      <p>${escapeHtml(phase?.beginner || "Stay with one task. Keep the interface boring on purpose.")}</p>
      <div class="focus-grid">
        <div class="focus-card">
          <strong>Current checklist</strong>
          ${focusChecks.length ? focusChecks.map((item, index) => {
            const key = index < buildCount ? `build:${index}` : `validation:${index - buildCount}`;
            return `<button class="check-row ${progress[key] ? "is-on" : ""}" type="button" data-phase-progress="${escapeHtml(phase.id)}" data-progress-key="${escapeHtml(key)}"><span class="box"></span><span>${escapeHtml(item)}</span></button>`;
          }).join("") : `<p class="tiny">No checklist for this phase yet.</p>`}
        </div>
        <label class="focus-card">
          <strong>Quick note</strong>
          <textarea data-note="${escapeHtml(phase.id)}" aria-label="Focus note">${escapeHtml(store.get().notes[phase.id] || "")}</textarea>
        </label>
      </div>
      <div class="action-row">
        ${button({ label: state.focus.running ? "Pause" : "Start", iconName: state.focus.running ? "ti-player-pause" : "ti-player-play", variant: "primary", attrs: "data-toggle-pomodoro" })}
        ${button({ label: "Complete session", iconName: "ti-check", attrs: "data-complete-session" })}
        ${button({ label: "Reset 25m", iconName: "ti-rotate", attrs: "data-reset-pomodoro" })}
      </div>
    </section>
  `;
}

function renderOnboarding(state) {
  const mount = document.querySelector("#onboarding");
  if (state.profile.onboarded) {
    mount.hidden = true;
    return;
  }
  mount.hidden = false;
  mount.innerHTML = `
    <div class="modal-backdrop"></div>
    <section class="onboarding-card" role="dialog" aria-modal="true" aria-label="Onboarding">
      <p class="eyebrow">Welcome</p>
      <h2>Set the pace once. The app handles the remembering.</h2>
      <form data-onboarding-form class="form-grid">
        <input name="name" placeholder="Name" aria-label="Name">
        <input name="goal" value="Build a job-ready full stack portfolio" aria-label="Study goal">
        <input name="hoursPerWeek" type="number" min="1" value="8" aria-label="Study hours per week">
        <button class="btn primary" type="submit">${icon("ti-check")}<span>Start roadmap</span></button>
      </form>
    </section>
  `;
}

function bindEvents() {
  document.addEventListener("click", handleClick);
  document.addEventListener("input", handleInput);
  document.addEventListener("change", handleChange);
  document.addEventListener("submit", handleSubmit);
  document.addEventListener("keydown", handleKeydown);
  document.addEventListener("dragstart", (event) => {
    const task = event.target.closest("[data-task-id]");
    if (task) ui.draggedTaskId = task.dataset.taskId;
  });
  document.addEventListener("dragover", (event) => {
    if (event.target.closest("[data-drop-zone]")) event.preventDefault();
  });
  document.addEventListener("drop", handleDrop);
  window.addEventListener("beforeunload", () => {
    store.update((state) => {
      state.resume.scrollY = window.scrollY;
      state.resume.updatedAt = new Date().toISOString();
    }, { persist: true });
  });
}

function handleClick(event) {
  const target = event.target;
  const trackToggle = target.closest("[data-track-toggle]");
  if (trackToggle) {
    ui.ideaTrackFilter = trackToggle.dataset.trackToggle;
    render();
    return;
  }
  const diffToggle = target.closest("[data-difficulty-toggle]");
  if (diffToggle) {
    ui.ideaDifficultyFilter = diffToggle.dataset.difficultyToggle;
    render();
    return;
  }
  const tab = target.closest("[data-tab]");
  if (tab) {
    setTab(tab.dataset.tab);
    const phaseId = tab.dataset.openPhase || tab.closest("[data-open-phase]")?.dataset.openPhase;
    if (phaseId) openPhase(phaseId);
    return;
  }

  const graphNode = target.closest("[data-graph-node]");
  if (graphNode) return selectGraphNode(graphNode.dataset.graphNode, { focus: true });

  const graphFilter = target.closest("[data-graph-filter]");
  if (graphFilter) {
    ui.graphFilter = graphFilter.dataset.graphFilter;
    render();
    return;
  }

  const graphZoom = target.closest("[data-graph-zoom]");
  if (graphZoom) return setGraphZoom(graphZoom.dataset.graphZoom);

  if (target.closest("[data-graph-center]")) return centerGraphSelection({ smooth: true });

  const modeButton = target.closest("[data-mode]");
  if (modeButton) {
    store.update((state) => {
      state.preferences.complexityMode = modeButton.dataset.mode;
    });
    return;
  }

  const closeCommand = target.closest("[data-close-command]");
  if (closeCommand) return closeCommandPalette();

  const command = target.closest("[data-command]");
  if (command) return runCommand(command.dataset.command);

  const togglePhase = target.closest("[data-toggle-phase]");
  if (togglePhase) return togglePhaseOpen(togglePhase.dataset.togglePhase);

  const open = target.closest("[data-open-phase]");
  if (open) {
    setTab(open.dataset.tab || "roadmap");
    openPhase(open.dataset.openPhase);
    return;
  }

  const progress = target.closest("[data-phase-progress]");
  if (progress) return togglePhaseProgress(progress.dataset.phaseProgress, progress.dataset.progressKey);

  const complete = target.closest("[data-complete-phase]");
  if (complete) return togglePhaseDone(complete.dataset.completePhase);

  const copyPrompt = target.closest("[data-copy-prompt]");
  if (copyPrompt) return copyText(phaseById(copyPrompt.dataset.copyPrompt).question);

  const planPhase = target.closest("[data-plan-phase]");
  if (planPhase) return planFromPhase(planPhase.dataset.planPhase);

  const setTrack = target.closest("[data-set-track]");
  if (setTrack) return setActiveTrack(setTrack.dataset.setTrack);

  const toggleTask = target.closest("[data-toggle-task]");
  if (toggleTask) return toggleTaskDone(toggleTask.dataset.toggleTask);

  const deleteTask = target.closest("[data-delete-task]");
  if (deleteTask) return deleteTaskById(deleteTask.dataset.deleteTask);

  const startFocus = target.closest("[data-start-focus]");
  if (startFocus) return startFocusMode(startFocus.dataset.startFocus);

  if (target.closest("[data-resume]")) return resumeWhereLeftOff();
  if (target.closest("[data-clear-done]")) return clearDoneTasks();
  if (target.closest("[data-add-project]")) return addProject();

  const importProject = target.closest("[data-import-project]");
  if (importProject) return importProjectFromPool(importProject.dataset.importProject);

  const deleteProject = target.closest("[data-delete-project]");
  if (deleteProject) return deleteProjectById(deleteProject.dataset.deleteProject);

  const copySnippet = target.closest("[data-copy-snippet]");
  if (copySnippet) return copySnippetById(copySnippet.dataset.copySnippet);

  const saveResearch = target.closest("[data-save-research]");
  if (saveResearch) return saveResearchItem(saveResearch.dataset.saveResearch);

  if (target.closest("[data-add-debug-log]")) return addDebugLog();
  if (target.closest("[data-export-backup]")) return exportBackup();
  if (target.closest("[data-import-backup]")) return document.querySelector("#backupInput").click();
  if (target.closest("[data-request-notifications]")) return requestNotifications();
  if (target.closest("[data-reset-app]")) return resetApp();
  if (target.closest("[data-close-focus]")) return closeFocus();
  if (target.closest("[data-toggle-pomodoro]")) return togglePomodoro();
  if (target.closest("[data-complete-session]")) return completeSession();
  if (target.closest("[data-reset-pomodoro]")) return resetPomodoro();
  if (target.closest("[data-theme-cycle]")) return cycleTheme();
  if (target.closest("[data-command-open]")) return openCommandPalette();
  if (target.closest("[data-toggle-filters]")) {
    ui.filtersOpen = !ui.filtersOpen;
    render();
    return;
  }
  if (target.closest("[data-mobile-menu]")) return toggleMobileNav();

  const trackInc = target.closest("[data-track-inc]");
  if (trackInc) return incrementTracker(trackInc.dataset.trackInc, 1);
  const trackDec = target.closest("[data-track-dec]");
  if (trackDec) return incrementTracker(trackDec.dataset.trackDec, -1);
  const checkToggle = target.closest("[data-checklist-toggle]");
  if (checkToggle) return toggleChecklist(checkToggle.dataset.checklistToggle);

  const deleteCustom = target.closest("[data-delete-custom-phase]");
  if (deleteCustom) return deleteCustomPhase(deleteCustom.dataset.deleteCustomPhase);

  const bookmark = target.closest("[data-bookmark-resource]");
  if (bookmark) return updateResource(bookmark.dataset.bookmarkResource, "bookmarked");
  const rate = target.closest("[data-rate-resource]");
  if (rate) return updateResource(rate.dataset.rateResource, "rating");
}

function handleInput(event) {
  const target = event.target;
  if (target.id === "searchInput") {
    store.update((state) => {
      state.query = target.value;
    });
    return;
  }
  if (target.id === "commandInput") {
    ui.commandQuery = target.value;
    render();
    return;
  }
  if (target.matches("[data-note]")) {
    const id = target.dataset.note;
    updateAutosave("Saving...");
    store.update((state) => {
      state.notes[id] = target.value;
      state.resume.phaseId = id;
      state.resume.updatedAt = new Date().toISOString();
    }, { notify: false });
    const preview = target.closest(".note-editor")?.querySelector(".markdown-preview");
    if (preview) preview.innerHTML = markdownToHtml(target.value);
    window.setTimeout(() => updateAutosave("Saved"), 250);
    return;
  }
  const projectField = target.closest("[data-project-field]");
  if (projectField) return updateProjectField(projectField);
  const projectScoreInput = target.closest("[data-project-score]");
  if (projectScoreInput) return updateProjectScore(projectScoreInput);
  const debugField = target.closest("[data-debug-field]");
  if (debugField) return updateDebugLog(debugField);
  const profileField = target.closest("[data-profile-field]");
  if (profileField) return updateProfile(profileField);
}

function handleChange(event) {
  const target = event.target;
  if (target.id === "ideaDifficultyFilter") {
    ui.ideaDifficultyFilter = target.value;
    render();
    return;
  }
  if (target.id === "ideaTrackFilter") {
    ui.ideaTrackFilter = target.value;
    render();
    return;
  }
  if (target.id === "graphTrackSelect") {
    ui.graphSelectedId = "";
    store.update((state) => {
      state.preferences.activeTrack = target.value;
      state.filters.track = target.value;
      state.activePhase = phasesForTrack(allPhases(), state)[0]?.id || state.activePhase;
      state.openPhase = state.activePhase;
      state.tab = "graph";
    });
    return;
  }
  const filterMap = {
    trackFilter: "track",
    statusFilter: "status",
    difficultyFilter: "difficulty",
    yearFilter: "year",
    technologyFilter: "technology",
    tagFilter: "tag"
  };
  if (filterMap[target.id]) {
    store.update((state) => {
      state.filters[filterMap[target.id]] = target.value;
      if (target.id === "trackFilter") {
        state.preferences.activeTrack = target.value;
        state.activePhase = phasesForTrack(allPhases(), state)[0]?.id || state.activePhase;
        state.openPhase = state.activePhase;
      }
    });
    return;
  }
  if (target.id === "themeSelect") {
    store.update((state) => {
      state.preferences.theme = target.value;
    });
    return;
  }
  if (target.id === "activeTrackSelect") {
    store.update((state) => {
      state.preferences.activeTrack = target.value;
      state.filters.track = target.value;
    });
    return;
  }
  if (target.id === "complexitySelect") {
    store.update((state) => {
      state.preferences.complexityMode = target.value;
    });
    return;
  }
  if (target.id === "reducedMotionToggle") {
    store.update((state) => {
      state.preferences.reducedMotion = target.checked;
    });
    return;
  }
  if (target.id === "backupInput" && target.files?.[0]) importBackupFile(target.files[0]);
}

function handleSubmit(event) {
  const form = event.target;
  if (form.matches("[data-task-form]")) {
    event.preventDefault();
    const formData = new FormData(form);
    const task = ensureTaskDefaults({
      title: formData.get("title").trim(),
      phaseId: formData.get("phaseId"),
      trackId: activeTrackId(store.get()),
      date: formData.get("date"),
      deadline: formData.get("deadline"),
      difficulty: formData.get("difficulty"),
      estimateMinutes: Number(formData.get("estimateMinutes")) || 25,
      recurrence: formData.get("recurrence")
    });
    store.update((state) => {
      state.tasks.push(task);
      state.activeTaskId = task.id;
    });
    showToast("Task added.");
    form.reset();
    return;
  }
  if (form.matches("[data-custom-phase-form]")) {
    event.preventDefault();
    const formData = new FormData(form);
    const title = formData.get("title").trim();
    if (!title) return;
    const activeTrack = activeTrackId(store.get());
    const activeGroup = data.tracks.find((track) => track.track.id === activeTrack)?.groups?.at(-1)?.id || "year3";
    const phase = {
      id: uid("custom_phase"),
      groupId: activeGroup,
      trackId: activeTrack,
      title,
      summary: "User-created learning phase",
      timeline: "Custom",
      year: "Custom",
      difficulty: formData.get("difficulty"),
      level: "Custom",
      icon: "ti-map-plus",
      color: "#5b8fff",
      estimateWeeks: 4,
      estimatedHours: 24,
      technologies: splitList(formData.get("technologies")),
      tags: ["custom"],
      dependencies: [],
      notePath: "",
      beginner: "Define a tiny outcome, build proof, and keep notes as you go.",
      learn: ["Define the topic", "Collect one primary resource", "Write one tiny example"],
      build: ["Create one proof project or exercise"],
      validation: ["Add notes and a project link"],
      resources: [],
      question: `Help me plan a learning phase for ${title}.`
    };
    store.update((state) => {
      state.customPhases.push(phase);
      state.openPhase = phase.id;
    });
    showToast("Custom phase added.");
    form.reset();
    return;
  }
  if (form.matches("[data-fitness-form]")) {
    event.preventDefault();
    const formData = new FormData(form);
    store.update((state) => {
      state.fitnessLogs.push({
        id: uid("fitness"),
        date: todayKey(),
        type: formData.get("type"),
        minutes: Number(formData.get("minutes")) || 30,
        effort: formData.get("effort"),
        bodyweight: formData.get("bodyweight"),
        progression: formData.get("progression")?.trim() || "",
        note: formData.get("note")?.trim() || ""
      });
    });
    showToast("Fitness session logged.");
    form.reset();
    return;
  }
  if (form.matches("[data-onboarding-form]")) {
    event.preventDefault();
    const formData = new FormData(form);
    store.update((state) => {
      state.profile.name = formData.get("name").trim();
      state.profile.goal = formData.get("goal").trim();
      state.profile.hoursPerWeek = Number(formData.get("hoursPerWeek")) || 8;
      state.profile.onboarded = true;
    });
    showToast("Roadmap ready.");
  }
}

function handleKeydown(event) {
  const graphNode = event.target.closest?.("[data-graph-node]");
  if (graphNode && ["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
    event.preventDefault();
    moveGraphFocus(graphNode, event.key);
    return;
  }
  if (event.target.classList?.contains("graph-canvas") && ["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"].includes(event.key)) {
    event.preventDefault();
    const delta = 48;
    event.target.scrollBy({
      left: event.key === "ArrowRight" ? delta : event.key === "ArrowLeft" ? -delta : 0,
      top: event.key === "ArrowDown" ? delta : event.key === "ArrowUp" ? -delta : 0,
      behavior: store.get().preferences.reducedMotion ? "auto" : "smooth"
    });
    return;
  }
  const commandKey = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k";
  if (commandKey) {
    event.preventDefault();
    openCommandPalette();
    return;
  }
  if (event.key === "Escape") {
    if (ui.commandOpen) closeCommandPalette();
    else if (store.get().focus.active) closeFocus();
  }
  if (event.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) {
    event.preventDefault();
    setTab("roadmap");
    window.requestAnimationFrame(() => document.querySelector("#searchInput")?.focus());
  }
}

function selectGraphNode(key, options = {}) {
  ui.graphSelectedId = key;
  const phaseId = key.startsWith("phase:")
    ? key.slice("phase:".length)
    : store.get().projects.find((project) => `project:${project.id}` === key)?.phaseId;
  if (phaseId) {
    store.update((state) => {
      state.activePhase = phaseId;
      state.resume.phaseId = phaseId;
      state.resume.updatedAt = new Date().toISOString();
    });
  } else {
    render();
  }
  window.requestAnimationFrame(() => {
    if (options.focus) focusGraphNodeByKey(key);
    if (options.center) centerGraphSelection({ smooth: true });
  });
}

function setGraphZoom(action) {
  const next = action === "in"
    ? ui.graphZoom + .1
    : action === "out"
      ? ui.graphZoom - .1
      : 1;
  ui.graphZoom = Math.min(1.25, Math.max(.75, Number(next.toFixed(2))));
  render();
  window.requestAnimationFrame(() => centerGraphSelection({ smooth: false }));
}

function centerGraphSelection(options = {}) {
  const key = ui.graphSelectedId;
  if (!key) return;
  const node = document.querySelector(`[data-graph-node="${CSS.escape(key)}"]`);
  const canvas = node?.closest(".graph-canvas");
  if (!node || !canvas) return;
  const zoom = Math.min(1.25, Math.max(.75, ui.graphZoom || 1));
  const left = node.offsetLeft * zoom - canvas.clientWidth / 2 + (node.offsetWidth * zoom) / 2;
  const top = node.offsetTop * zoom - canvas.clientHeight / 2 + (node.offsetHeight * zoom) / 2;
  canvas.scrollTo({
    left: Math.max(0, left),
    top: Math.max(0, top),
    behavior: options.smooth && !store.get().preferences.reducedMotion ? "smooth" : "auto"
  });
}

function focusGraphNodeByKey(key) {
  document.querySelector(`[data-graph-node="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}

function moveGraphFocus(currentNode, key) {
  const nodes = [...document.querySelectorAll("[data-graph-node]")]
    .map((node) => ({
      node,
      key: node.dataset.graphNode,
      x: Number(node.dataset.graphX) || 0,
      y: Number(node.dataset.graphY) || 0
    }))
    .sort((a, b) => a.x - b.x || a.y - b.y);
  const current = nodes.find((item) => item.node === currentNode);
  if (!current || nodes.length < 2) return;
  if (key === "Home") return selectGraphNode(nodes[0].key, { focus: true, center: true });
  if (key === "End") return selectGraphNode(nodes.at(-1).key, { focus: true, center: true });
  const candidates = nodes.filter((item) => {
    const dx = item.x - current.x;
    const dy = item.y - current.y;
    if (key === "ArrowRight") return dx > 8;
    if (key === "ArrowLeft") return dx < -8;
    if (key === "ArrowDown") return dy > 8;
    if (key === "ArrowUp") return dy < -8;
    return false;
  });
  const next = candidates
    .map((item) => {
      const dx = Math.abs(item.x - current.x);
      const dy = Math.abs(item.y - current.y);
      const primary = key === "ArrowRight" || key === "ArrowLeft" ? dx : dy;
      const secondary = key === "ArrowRight" || key === "ArrowLeft" ? dy : dx;
      return { item, score: primary * 1.8 + secondary };
    })
    .sort((a, b) => a.score - b.score)[0]?.item;
  if (next) selectGraphNode(next.key, { focus: true, center: true });
}

function handleDrop(event) {
  const targetTask = event.target.closest("[data-task-id]");
  if (!ui.draggedTaskId || !targetTask || ui.draggedTaskId === targetTask.dataset.taskId) return;
  event.preventDefault();
  store.update((state) => {
    const tasks = state.tasks;
    const from = tasks.findIndex((task) => task.id === ui.draggedTaskId);
    const to = tasks.findIndex((task) => task.id === targetTask.dataset.taskId);
    if (from < 0 || to < 0) return;
    const [moved] = tasks.splice(from, 1);
    tasks.splice(to, 0, moved);
    tasks.forEach((task, index) => {
      task.order = index;
    });
  });
  showToast("Tasks reordered.");
}

function setTab(tab) {
  store.update((state) => {
    state.tab = tab;
    if (tab === "fitness") {
      state.preferences.activeTrack = "fitness";
      state.filters.track = "fitness";
    }
  }, { persist: false });
}

function openPhase(id) {
  store.update((state) => {
    state.openPhase = id;
    state.activePhase = id;
    state.resume.phaseId = id;
    state.resume.updatedAt = new Date().toISOString();
  });
  window.requestAnimationFrame(() => document.querySelector(`#phase-${CSS.escape(id)}`)?.scrollIntoView({ behavior: "smooth", block: "start" }));
}

function togglePhaseOpen(id) {
  store.update((state) => {
    state.openPhase = state.openPhase === id ? "" : id;
    state.activePhase = id;
  });
}

function togglePhaseProgress(phaseId, key) {
  store.update((state) => {
    state.phaseProgress[phaseId] ||= {};
    state.phaseProgress[phaseId][key] = !state.phaseProgress[phaseId][key];
    state.resume.phaseId = phaseId;
    state.resume.updatedAt = new Date().toISOString();
  });
}

function togglePhaseDone(id) {
  const phase = phaseById(id);
  const state = store.get();
  const done = state.donePhases.includes(id);
  const readiness = phaseReadiness(phase, state);
  if (!done && readiness < 60) {
    showToast("Add a little more proof first: checklist, notes, task, or session.");
    return;
  }
  store.update((next) => {
    next.donePhases = done ? next.donePhases.filter((phaseId) => phaseId !== id) : [...new Set([...next.donePhases, id])];
    next.openPhase = id;
  });
  showToast(done ? "Phase reopened." : "Phase completed.");
}

function phaseReadiness(phase, state) {
  const progress = state.phaseProgress[phase.id] || {};
  const totalChecks = ["learn", "build", "validation"].reduce((sum, type) => sum + (phase[type]?.length || 0), 0);
  const checked = Object.values(progress).filter(Boolean).length;
  const checklistScore = totalChecks ? (checked / totalChecks) * 70 : 0;
  const noteScore = (state.notes[phase.id] || "").trim().length > 160 ? 15 : 0;
  const sessionScore = state.sessions.some((session) => session.phaseId === phase.id) ? 10 : 0;
  const taskScore = state.tasks.some((task) => task.phaseId === phase.id && task.done) ? 5 : 0;
  return Math.min(100, Math.round(checklistScore + noteScore + sessionScore + taskScore));
}

function skillDepthModel() {
  return [
    { label: "Awareness", min: 0 },
    { label: "Basic usage", min: 18 },
    { label: "Independent usage", min: 38 },
    { label: "Project usage", min: 58 },
    { label: "Advanced understanding", min: 78 },
    { label: "Can teach others", min: 92 }
  ];
}

function skillDepthLabel(readiness) {
  return [...skillDepthModel()].reverse().find((level) => readiness >= level.min)?.label || "Awareness";
}

function trackIgnoreDefaults(trackId) {
  const defaults = {
    fullstack: ["Microservices", "Kubernetes", "premature optimization", "framework hopping"],
    "ai-ml": ["Giant model training", "advanced math proofs too early", "GPU obsession", "paper collecting without implementation"],
    cybersecurity: ["Illegal/offensive material", "edgy hacker content", "tool use without permission scope", "unrealistic exploit shortcuts"],
    fitness: ["Calorie obsession", "maxing out early", "complicated split changes", "social comparison"]
  };
  return defaults[trackId] || ["Unneeded complexity until the current phase works."];
}

function planFromPhase(id) {
  const phase = phaseById(id);
  const task = ensureTaskDefaults({
    title: phase.build?.[0] || `Practice ${phase.title}`,
    phaseId: id,
    trackId: phase.trackId,
    difficulty: phase.difficulty === "advanced" ? "hard" : phase.difficulty === "beginner" ? "easy" : "medium"
  });
  store.update((state) => {
    state.tasks.push(task);
    state.tab = "planner";
    state.activeTaskId = task.id;
  });
  showToast("Task planned for today.");
}

function setActiveTrack(trackId) {
  store.update((state) => {
    state.preferences.activeTrack = trackId;
    state.filters.track = trackId;
    const first = phasesForTrack(allPhases(), state)[0];
    if (first) {
      state.activePhase = first.id;
      state.openPhase = first.id;
      state.resume.phaseId = first.id;
    }
    state.tab = "roadmap";
  });
}

function saveResearchItem(id) {
  store.update((state) => {
    state.savedResearch = state.savedResearch.includes(id)
      ? state.savedResearch.filter((item) => item !== id)
      : [...state.savedResearch, id];
  });
  showToast("Research library updated.");
}

function tasksForDate(state, date) {
  return state.tasks
    .filter((task) => task.date === date || (!task.done && task.deadline === date))
    .sort((a, b) => (a.order || 0) - (b.order || 0));
}

function toggleTaskDone(id) {
  store.update((state) => {
    const task = state.tasks.find((item) => item.id === id);
    if (!task) return;
    task.done = !task.done;
    if (task.done) {
      task.completedAt = new Date().toISOString();
      if (task.recurrence === "daily" || task.recurrence === "weekly") {
        const nextDate = new Date(task.date || todayKey());
        nextDate.setDate(nextDate.getDate() + (task.recurrence === "daily" ? 1 : 7));
        state.tasks.push(ensureTaskDefaults({
          ...task,
          id: uid("task"),
          date: todayKey(nextDate),
          done: false,
          completedAt: "",
          order: Date.now()
        }));
      }
    }
  });
}

function deleteTaskById(id) {
  store.update((state) => {
    state.tasks = state.tasks.filter((task) => task.id !== id);
  });
}

function clearDoneTasks() {
  store.update((state) => {
    state.tasks = state.tasks.filter((task) => !task.done);
  });
  showToast("Done tasks cleared.");
}

function startFocusMode(taskId = "") {
  const state = store.get();
  const task = state.tasks.find((item) => item.id === taskId) || state.tasks.find((item) => !item.done);
  const phaseId = task?.phaseId || state.activePhase || state.resume.phaseId || "p0";
  store.update((next) => {
    next.focus = {
      active: true,
      mode: "pomodoro",
      taskId: task?.id || "",
      phaseId,
      startedAt: new Date().toISOString(),
      secondsLeft: next.focus.secondsLeft > 0 ? next.focus.secondsLeft : 25 * 60,
      running: true
    };
    next.activeTaskId = task?.id || "";
    next.activePhase = phaseId;
  });
}

function closeFocus() {
  store.update((state) => {
    state.focus.active = false;
    state.focus.running = false;
  });
}

function togglePomodoro() {
  store.update((state) => {
    state.focus.running = !state.focus.running;
    if (state.focus.running && !state.focus.startedAt) state.focus.startedAt = new Date().toISOString();
  });
}

function resetPomodoro() {
  store.update((state) => {
    state.focus.secondsLeft = 25 * 60;
    state.focus.running = false;
  });
}

function completeSession(minutes = 25) {
  store.update((state) => {
    state.sessions.push({
      id: uid("session"),
      date: todayKey(),
      minutes,
      phaseId: state.focus.phaseId || state.activePhase,
      taskId: state.focus.taskId,
      startedAt: state.focus.startedAt || new Date().toISOString(),
      completedAt: new Date().toISOString()
    });
    if (state.focus.taskId) {
      const task = state.tasks.find((item) => item.id === state.focus.taskId);
      if (task) task.done = true;
    }
    state.focus.running = false;
    state.focus.secondsLeft = 25 * 60;
    state.focus.active = false;
  });
  showToast("Session logged.");
}

function startTimerLoop() {
  window.clearInterval(timerHandle);
  timerHandle = window.setInterval(() => {
    const state = store.get();
    if (!state.focus.running || !state.focus.active) return;
    if (state.focus.secondsLeft <= 1) {
      completeSession(25);
      notify("Pomodoro complete", "A 25-minute study session was logged.");
      return;
    }
    store.update((next) => {
      next.focus.secondsLeft -= 1;
    });
  }, 1000);
}

function addProject() {
  const trackId = activeTrackId(store.get());
  store.update((state) => {
    state.projects.unshift(ensureProjectDefaults({
      title: starterProjectTitle(trackId),
      trackId,
      phaseId: defaultProjectPhaseId(trackId)
    }));
  });
}

function importProjectFromPool(id) {
  const pool = data.projectsPool?.projects || [];
  const idea = pool.find((item) => item.id === id);
  if (!idea) return;
  store.update((state) => {
    state.projects.unshift(ensureProjectDefaults({
      title: idea.title,
      trackId: idea.trackId,
      phaseId: idea.phaseId || defaultProjectPhaseId(idea.trackId),
      notes: `${idea.summary}\n\nKey Deliverables:\n${idea.deliverables.map((item) => `- ${item}`).join("\n")}`,
      tech: idea.tech || []
    }));
  });
  showToast(`"${idea.title}" added to your tracker.`);
}

function deleteProjectById(id) {
  store.update((state) => {
    state.projects = state.projects.filter((project) => project.id !== id);
  });
}

function updateProjectField(input) {
  const card = input.closest("[data-project-id]");
  const id = card?.dataset.projectId;
  const field = input.dataset.projectField;
  store.update((state) => {
    const project = state.projects.find((item) => item.id === id);
    if (!project) return;
    if (field === "screenshotsText") project.screenshots = splitList(input.value);
    else if (field === "techText") project.tech = splitList(input.value);
    else project[field] = input.value;
  }, { notify: false });
}

function updateProjectScore(input) {
  const card = input.closest("[data-project-id]");
  const id = card?.dataset.projectId;
  const key = input.dataset.projectScore;
  store.update((state) => {
    const project = state.projects.find((item) => item.id === id);
    if (!project) return;
    project.score ||= {};
    project.score[key] = Number(input.value);
  }, { notify: false });
}

function addDebugLog() {
  const prompt = data.systems.reflectionPrompts[Math.floor(Math.random() * data.systems.reflectionPrompts.length)];
  const trackId = activeTrackId(store.get());
  store.update((state) => {
    state.debugLogs.unshift({
      id: uid("debug"),
      trackId,
      title: "New debugging note",
      body: prompt,
      createdAt: new Date().toISOString()
    });
  });
}

function updateDebugLog(input) {
  store.update((state) => {
    const log = state.debugLogs.find((item) => item.id === input.dataset.debugId);
    if (!log) return;
    log[input.dataset.debugField] = input.value;
  }, { notify: false });
}

function updateProfile(input) {
  const value = input.type === "number" ? Number(input.value) : input.value;
  store.update((state) => {
    state.profile[input.dataset.profileField] = value;
  }, { notify: false });
}

function incrementTracker(value, delta) {
  const [namespace, id] = value.split(":");
  store.update((state) => {
    state[namespace] ||= {};
    state[namespace][id] = Math.max(0, (state[namespace][id] || 0) + delta);
  });
}

function toggleChecklist(value) {
  const [namespace, id] = value.split(":");
  const key = `${namespace}Checklist`;
  store.update((state) => {
    state[key] ||= {};
    state[key][id] = !state[key][id];
  });
}

function deleteCustomPhase(id) {
  store.update((state) => {
    state.customPhases = state.customPhases.filter((phase) => phase.id !== id);
    state.donePhases = state.donePhases.filter((phaseId) => phaseId !== id);
  });
}

function updateResource(value, action) {
  const [phaseId, index, rating] = value.split(":");
  const key = `${phaseId}:${index}`;
  store.update((state) => {
    state.resources[key] ||= {};
    if (action === "bookmarked") state.resources[key].bookmarked = !state.resources[key].bookmarked;
    if (action === "rating") state.resources[key].rating = Number(rating);
  });
  showToast(action === "rating" ? "Resource rated." : "Bookmark updated.");
}

function resumeWhereLeftOff() {
  const resume = store.get().resume;
  setTab(resume.taskId ? "planner" : "roadmap");
  if (resume.phaseId) openPhase(resume.phaseId);
  window.setTimeout(() => window.scrollTo({ top: resume.scrollY || 0, behavior: "smooth" }), 80);
}

function exportBackup() {
  const backup = storage.exportBackup(store.get(), { app: data.roadmap.title });
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `fullstack-roadmap-backup-${todayKey()}.json`;
  link.click();
  URL.revokeObjectURL(url);
  showToast("Backup exported.");
}

async function importBackupFile(file) {
  try {
    const payload = JSON.parse(await file.text());
    const next = await storage.importBackup(payload);
    store.set(next);
    showToast("Backup imported.");
  } catch (error) {
    showToast(error.message);
  }
}

async function resetApp() {
  if (!confirm("Reset all local roadmap progress, notes, tasks, and projects?")) return;
  const next = await storage.reset();
  store.set(next);
}

function copySnippetById(id) {
  const snippet = data.snippets.find((item) => item.id === id);
  if (snippet) copyText(snippet.code);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    showToast("Copied.");
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
    showToast("Copied.");
  }
}

function openCommandPalette() {
  ui.commandOpen = true;
  ui.commandQuery = "";
  render();
}

function closeCommandPalette() {
  ui.commandOpen = false;
  render();
}

function getCommands(phases, stats) {
  const commands = [
    ...tabs.map((tab) => ({
      id: `tab:${tab.id}`,
      label: `Open ${tab.label}`,
      icon: tab.icon,
      hint: "Navigate",
      run: () => setTab(tab.id)
    })),
    { id: "theme", label: "Cycle theme", icon: "ti-sun-moon", hint: "Dark, light, system", run: cycleTheme },
    { id: "export", label: "Export backup", icon: "ti-download", hint: "Save JSON backup", run: exportBackup },
    { id: "add-task", label: "Add task", icon: "ti-calendar-plus", hint: "Open the daily planner", run: () => setTab("planner") },
    { id: "search-roadmap", label: "Search roadmap", icon: "ti-search", hint: "Jump to roadmap search", run: focusRoadmapSearch },
    { id: "open-snippets", label: "Open snippets", icon: "ti-bookmarks", hint: "Browse copyable examples", run: () => setTab("resources") },
    { id: "focus", label: "Start Pomodoro", icon: "ti-player-play", hint: "Open focus mode", run: () => startFocusMode() },
    { id: "resume", label: "Resume where I left off", icon: "ti-refresh", hint: store.get().resume.phaseId || "", run: resumeWhereLeftOff },
    { id: "add-project", label: "Add portfolio project", icon: "ti-briefcase", hint: `${stats.trackedProjects} tracked`, run: () => { addProject(); setTab("projects"); } }
  ];
  data.tracks.forEach((trackData) => {
    commands.push({
      id: `track:${trackData.track.id}`,
      label: `Switch to ${trackData.track.title}`,
      icon: "ti-map",
      hint: trackData.track.intent,
      keywords: `${trackData.track.shortTitle} ${trackData.track.mode}`,
      run: () => setActiveTrack(trackData.track.id)
    });
  });
  phases.forEach((phase) => {
    commands.push({
      id: `phase:${phase.id}`,
      label: phase.title,
      icon: phase.icon,
      hint: phase.summary,
      keywords: `${phase.tags?.join(" ")} ${phase.technologies?.join(" ")}`,
      run: () => {
        setTab("roadmap");
        openPhase(phase.id);
      }
    });
  });
  return commands;
}

function runCommand(id) {
  const command = getCommands(allPhases(), computeStats(allPhases(), store.get())).find((item) => item.id === id);
  closeCommandPalette();
  command?.run();
}

function focusRoadmapSearch() {
  setTab("roadmap");
  window.requestAnimationFrame(() => document.querySelector("#searchInput")?.focus());
}

function cycleTheme() {
  const order = ["system", "dark", "light"];
  store.update((state) => {
    const index = order.indexOf(state.preferences.theme);
    state.preferences.theme = order[(index + 1) % order.length];
  });
}

function toggleMobileNav() {
  ui.mobileNavOpen = !ui.mobileNavOpen;
  document.querySelector("#desktopNav")?.classList.toggle("is-open", ui.mobileNavOpen);
}

function openOnboarding() {
  render();
}

function applyPreferences(preferences) {
  const root = document.documentElement;
  root.dataset.theme = preferences.theme;
  root.dataset.motion = preferences.reducedMotion ? "reduced" : "full";
}

function updateAutosave(text) {
  ui.autosaveText = text;
  const el = document.querySelector("#autosaveState");
  if (el) el.textContent = text;
}

function select(id, value, options) {
  return `
    <select id="${escapeHtml(id)}" aria-label="${escapeHtml(id.replace(/Filter|Select/g, ""))}">
      ${options.map(([optionValue, label]) => `<option value="${escapeHtml(optionValue)}" ${value === optionValue ? "selected" : ""}>${escapeHtml(label)}</option>`).join("")}
    </select>
  `;
}

function phaseSelect(phases, name, selected, attrs = "") {
  return `
    <select name="${escapeHtml(name)}" ${attrs} aria-label="Roadmap phase">
      ${phases.map((phase) => `<option value="${escapeHtml(phase.id)}" ${selected === phase.id ? "selected" : ""}>${escapeHtml(phase.title)}</option>`).join("")}
    </select>
  `;
}

function statCard(label, value, detail, iconName) {
  return `<article class="panel stat-panel"><span>${icon(iconName)} ${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(detail)}</small></article>`;
}

function barChart(series) {
  const max = Math.max(...series.map((item) => item.minutes), 1);
  return `<div class="bar-chart">${series.map((item) => `<div class="bar" style="--h:${Math.max(4, (item.minutes / max) * 100)}%"><span>${escapeHtml(item.label)}</span><strong>${item.minutes}</strong></div>`).join("")}</div>`;
}

function renderHeatmap(days) {
  return `<div class="heatmap">${days.map((day) => `<span data-level="${day.level}" title="${escapeHtml(day.date)}: ${day.minutes} minutes" aria-label="${escapeHtml(day.date)} ${day.minutes} minutes"></span>`).join("")}</div>`;
}

function dueNotifications(state) {
  const today = todayKey();
  const taskCount = state.tasks.filter((task) => !task.done && (task.deadline === today || task.date === today)).length;
  const reminders = state.reminders.filter((reminder) => reminder.date <= today && !reminder.done);
  return [
    taskCount ? `${taskCount} task${taskCount === 1 ? "" : "s"} due today` : "",
    ...reminders.map((reminder) => reminder.title)
  ].filter(Boolean).slice(0, 3);
}

function checkDueReminders() {
  const notices = dueNotifications(store.get());
  if (notices.length) showToast(notices[0]);
}

async function requestNotifications() {
  if (!("Notification" in window)) {
    showToast("Browser notifications are not supported here.");
    return;
  }
  const permission = await Notification.requestPermission();
  showToast(permission === "granted" ? "Notifications enabled." : "Notifications not enabled.");
}

function notify(title, body) {
  showToast(body);
  if ("Notification" in window && Notification.permission === "granted") {
    new Notification(title, { body });
  }
}

function registerServiceWorker() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("service-worker.js").catch((error) => console.warn("Service worker failed.", error));
  }
}

function formatTime(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function titleCase(value) {
  return String(value || "").replace(/[-_]/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function splitList(value) {
  return String(value || "").split(",").map((item) => item.trim()).filter(Boolean);
}

function slug(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

window.addEventListener("error", (event) => {
  console.error(event.error);
  showToast("An error was caught safely. Check the console for details.");
});

function showToast(message) {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.classList.add("is-visible");
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => toast.classList.remove("is-visible"), 2400);
}
