import { storage } from "./storage.js";

export function createStore(initialState) {
  let state = initialState;
  const listeners = new Set();
  let saveTimer = 0;

  function notify() {
    listeners.forEach((listener) => listener(state));
  }

  function scheduleSave() {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => storage.save(state), 180);
  }

  return {
    get() {
      return state;
    },
    set(next, options = {}) {
      state = typeof next === "function" ? next(state) : next;
      if (options.notify !== false) notify();
      if (options.persist !== false) scheduleSave();
    },
    update(mutator, options = {}) {
      const draft = structuredClone(state);
      mutator(draft);
      state = draft;
      if (options.notify !== false) notify();
      if (options.persist !== false) scheduleSave();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async persistNow() {
      await storage.save(state);
    }
  };
}

export function todayKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function uid(prefix = "id") {
  if (window.crypto?.randomUUID) return `${prefix}_${crypto.randomUUID()}`;
  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

export function ensureTaskDefaults(task) {
  return {
    id: uid("task"),
    title: "",
    phaseId: "",
    trackId: "",
    date: todayKey(),
    deadline: "",
    difficulty: "medium",
    estimateMinutes: 25,
    tags: [],
    recurrence: "none",
    done: false,
    order: Date.now(),
    createdAt: new Date().toISOString(),
    ...task
  };
}

export function ensureProjectDefaults(project) {
  return {
    id: uid("project"),
    title: "New portfolio project",
    phaseId: "p10",
    trackId: "fullstack",
    status: "planned",
    stage: "tiny",
    tags: [],
    tech: [],
    repoUrl: "",
    liveUrl: "",
    screenshots: [],
    notes: "",
    score: {
      problem: 0,
      ui: 0,
      code: 0,
      deployment: 0,
      readme: 0
    },
    createdAt: new Date().toISOString(),
    ...project
  };
}
