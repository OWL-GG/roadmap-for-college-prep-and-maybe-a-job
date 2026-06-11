export function validateTrackData(trackData) {
  if (!trackData?.track?.id) throw new Error("Track is missing an id.");
  if (!Array.isArray(trackData.groups)) throw new Error(`${trackData.track.id} groups must be an array.`);
  if (!Array.isArray(trackData.phases)) throw new Error(`${trackData.track.id} phases must be an array.`);

  const groupIds = new Set(trackData.groups.map((group) => group.id));
  const phaseIds = new Set(trackData.phases.map((phase) => phase.id));
  trackData.phases.forEach((phase) => {
    if (!phase.id || !phase.title) throw new Error(`${trackData.track.id} has an invalid phase.`);
    if (!groupIds.has(phase.groupId)) throw new Error(`${phase.id} references an unknown group.`);
    ["technologies", "tags", "dependencies", "learn", "build", "validation", "resources", "ignoreEarly"].forEach((key) => {
      if (!Array.isArray(phase[key])) throw new Error(`${phase.id}.${key} must be an array.`);
    });
    phase.dependencies.forEach((dependency) => {
      if (!phaseIds.has(dependency)) {
        throw new Error(`${phase.id} depends on ${dependency}, which is outside its isolated track.`);
      }
    });
  });

  return trackData;
}

export function validateResourceDatabase(database) {
  if (!Array.isArray(database?.resources)) throw new Error("Resource database is missing resources.");
  database.resources.forEach((resource) => {
    if (!resource.id || !resource.url?.startsWith("https://")) {
      throw new Error("Every resource needs an id and https URL.");
    }
    if (!isAllowedResourceHost(resource.trackId, resource.url)) {
      throw new Error(`${resource.id} is not in the allowed source list for ${resource.trackId}.`);
    }
  });
  return database;
}

function isAllowedResourceHost(trackId, url) {
  const allowed = {
    fullstack: [
      "developer.mozilla.org",
      "react.dev",
      "nextjs.org",
      "typescriptlang.org",
      "nodejs.org",
      "postgresql.org",
      "prisma.io",
      "vercel.com",
      "theodinproject.com",
      "freecodecamp.org",
      "cs50.harvard.edu",
      "roadmap.sh",
      "fullstackopen.com"
    ],
    "ai-ml": [
      "docs.python.org",
      "ocw.mit.edu",
      "khanacademy.org",
      "statlearning.com",
      "developers.google.com",
      "kaggle.com",
      "scikit-learn.org",
      "deeplearning.ai",
      "course.fast.ai",
      "pytorch.org",
      "huggingface.co",
      "fullstackdeeplearning.com",
      "paperswithcode.com",
      "arxiv.org",
      "distill.pub",
      "d2l.ai",
      "karpathy.ai"
    ],
    cybersecurity: [
      "owasp.org",
      "cheatsheetseries.owasp.org",
      "portswigger.net",
      "tryhackme.com",
      "academy.hackthebox.com",
      "netacad.com",
      "linuxjourney.com",
      "overthewire.org",
      "developer.mozilla.org",
      "wireshark.org",
      "nmap.org",
      "cryptopals.com"
    ],
    fitness: [
      "rpstrength.com",
      "strongerbyscience.com",
      "exrx.net",
      "barbellmedicine.com",
      "youtube.com",
      "fitloop.co",
      "stevenlow.org",
      "antranik.org",
      "gymnasticbodies.com",
      "fitnessfaqs.com"
    ]
  };
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return (allowed[trackId] || []).some((item) => host === item || host.endsWith(`.${item}`));
  } catch (e) {
    return false;
  }
}

export function validateProjectsPool(pool) {
  if (!pool || !Array.isArray(pool.projects)) {
    throw new Error("Projects pool is missing the projects array.");
  }
  pool.projects.forEach((proj) => {
    if (!proj.id || !proj.title || !proj.trackId || !proj.difficulty) {
      throw new Error(`Project ${proj.id || "unknown"} is missing required fields.`);
    }
  });
  return pool;
}
