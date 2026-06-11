export function fuzzyScore(query, text) {
  const needle = normalize(query);
  const haystack = normalize(text);
  if (!needle) return 1;
  if (haystack.includes(needle)) return 100 + needle.length;

  let score = 0;
  let lastIndex = -1;
  for (const char of needle) {
    const index = haystack.indexOf(char, lastIndex + 1);
    if (index === -1) return 0;
    score += index === lastIndex + 1 ? 8 : 2;
    lastIndex = index;
  }
  return score;
}

export function filterPhases(phases, state) {
  const query = state.query || "";
  return phases
    .map((phase) => {
      const text = [
        phase.title,
        phase.summary,
        phase.timeline,
        phase.level,
        phase.year,
        phase.difficulty,
        ...(phase.technologies || []),
        ...(phase.tags || []),
        ...(phase.learn || []),
        ...(phase.build || [])
      ].join(" ");
      return { phase, score: fuzzyScore(query, text) };
    })
    .filter(({ phase, score }) => {
      if (query && score === 0) return false;
      if (state.filters.track && state.filters.track !== "all" && phase.trackId !== state.filters.track) return false;
      if (state.filters.status === "incomplete" && state.donePhases.includes(phase.id)) return false;
      if (state.filters.status === "complete" && !state.donePhases.includes(phase.id)) return false;
      if (state.filters.difficulty !== "all" && phase.difficulty !== state.filters.difficulty) return false;
      if (state.filters.year !== "all" && phase.year !== state.filters.year) return false;
      if (state.filters.technology !== "all" && !(phase.technologies || []).includes(state.filters.technology)) return false;
      if (state.filters.tag !== "all" && !(phase.tags || []).includes(state.filters.tag)) return false;
      return true;
    })
    .sort((a, b) => b.score - a.score)
    .map(({ phase }) => phase);
}

export function uniqueOptions(phases, key) {
  const values = new Set();
  phases.forEach((phase) => {
    const value = phase[key];
    if (Array.isArray(value)) value.forEach((item) => values.add(item));
    else if (value) values.add(value);
  });
  return [...values].sort((a, b) => a.localeCompare(b));
}

function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9+#. ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
