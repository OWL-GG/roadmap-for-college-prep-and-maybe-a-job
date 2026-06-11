export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[char]);
}

export function icon(name, label = "") {
  const aria = label ? ` aria-label="${escapeHtml(label)}"` : " aria-hidden=\"true\"";
  return `<i class="ti ${escapeHtml(name)}"${aria}></i>`;
}

export function button({ label, iconName = "", variant = "", attrs = "" }) {
  const klass = ["btn", variant].filter(Boolean).join(" ");
  return `<button class="${klass}" type="button" ${attrs}>${iconName ? icon(iconName) : ""}<span>${escapeHtml(label)}</span></button>`;
}

export function chip(label, tone = "") {
  return `<span class="chip ${tone}">${escapeHtml(label)}</span>`;
}

export function progressBar(value, label = "") {
  const safe = Math.max(0, Math.min(100, Number(value) || 0));
  return `<div class="progress-line" role="progressbar" aria-valuenow="${safe}" aria-valuemin="0" aria-valuemax="100" aria-label="${escapeHtml(label || "Progress")}"><span style="width:${safe}%"></span></div>`;
}

export function emptyState(iconName, title, body) {
  return `
    <div class="empty">
      ${icon(iconName)}
      <strong>${escapeHtml(title)}</strong>
      <p>${escapeHtml(body)}</p>
    </div>
  `;
}
