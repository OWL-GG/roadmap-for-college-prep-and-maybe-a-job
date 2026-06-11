export const STORAGE_KEY = "fsr4_workspace";

const fallbackState = {
  schemaVersion: 5,
  profile: {
    onboarded: false,
    name: "",
    hoursPerWeek: 8,
    goal: "Build a job-ready full stack portfolio",
    primaryTrack: "fullstack"
  },
  preferences: {
    theme: "system",
    reducedMotion: false,
    sidebarCollapsed: false,
    complexityMode: "beginner",
    activeTrack: "fullstack"
  },
  donePhases: [],
  phaseProgress: {},
  notes: {},
  tasks: [],
  projects: [],
  sessions: [],
  habits: {},
  checks: {},
  resources: {},
  dsa: {},
  interview: {},
  debugLogs: [],
  reminders: [],
  savedResearch: [],
  fitnessLogs: [],
  bodyweightLogs: [],
  customPhases: [],
  notifications: [],
  openPhase: "p0",
  activePhase: "p0",
  activeTaskId: "",
  tab: "overview",
  query: "",
  filters: {
    track: "fullstack",
    status: "all",
    difficulty: "all",
    year: "all",
    technology: "all",
    tag: "all"
  },
  focus: {
    active: false,
    mode: "pomodoro",
    taskId: "",
    phaseId: "p0",
    startedAt: "",
    secondsLeft: 25 * 60,
    running: false
  },
  resume: {
    phaseId: "p0",
    taskId: "",
    scrollY: 0,
    updatedAt: ""
  }
};

function clone(value) {
  if (typeof structuredClone !== "undefined") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

function mergeState(saved) {
  const base = clone(fallbackState);
  if (!saved || typeof saved !== "object") return base;
  return {
    ...base,
    ...saved,
    schemaVersion: base.schemaVersion,
    profile: { ...base.profile, ...(saved.profile || {}) },
    preferences: { ...base.preferences, ...(saved.preferences || {}) },
    filters: { ...base.filters, ...(saved.filters || {}) },
    focus: { ...base.focus, ...(saved.focus || {}) },
    resume: { ...base.resume, ...(saved.resume || {}) }
  };
}

class LocalStorageAdapter {
  constructor(key) {
    this.key = key;
    this.memory = null;
  }

  async load() {
    try {
      const raw = window.localStorage.getItem(this.key);
      return mergeState(raw ? JSON.parse(raw) : null);
    } catch (error) {
      console.warn("Storage load failed, using memory fallback.", error);
      return mergeState(this.memory);
    }
  }

  async save(value) {
    const merged = mergeState(value);
    try {
      window.localStorage.setItem(this.key, JSON.stringify(merged));
      this.memory = merged;
    } catch (error) {
      console.warn("Storage save failed, using memory fallback.", error);
      this.memory = merged;
    }
  }

  async clear() {
    try {
      window.localStorage.removeItem(this.key);
    } catch (error) {
      console.warn("Storage clear failed.", error);
    }
    this.memory = null;
  }
}

class RemoteSyncAdapter {
  constructor() {
    this.enabled = false;
    this.queue = [];
  }

  async enqueue(change) {
    const uuid = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `sync_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    this.queue.push({
      id: uuid,
      change,
      createdAt: new Date().toISOString()
    });
  }

  async flush() {
    return {
      ok: false,
      reason: "Remote sync is prepared for Supabase or Firebase, but no project credentials are configured yet.",
      queued: this.queue.length
    };
  }
}

export class SyncSafeStorage {
  constructor(local = new LocalStorageAdapter(STORAGE_KEY), remote = new RemoteSyncAdapter()) {
    this.local = local;
    this.remote = remote;
  }

  defaults() {
    return clone(fallbackState);
  }

  async load() {
    return this.local.load();
  }

  async save(value) {
    await this.local.save(value);
    await this.remote.enqueue({ type: "state:update", value });
  }

  async importBackup(payload) {
    if (!payload || payload.kind !== "fullstack-roadmap-backup") {
      throw new Error("This file is not a roadmap backup.");
    }
    const next = mergeState(payload.state);
    await this.save(next);
    return next;
  }

  exportBackup(state, meta = {}) {
    return {
      kind: "fullstack-roadmap-backup",
      version: 5,
      exportedAt: new Date().toISOString(),
      meta,
      state: mergeState(state)
    };
  }

  async reset() {
    await this.local.clear();
    return this.defaults();
  }
}

export const storage = new SyncSafeStorage();
