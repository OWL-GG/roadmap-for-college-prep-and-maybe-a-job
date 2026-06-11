import { escapeHtml } from "../components/ui.js";

export function markdownToHtml(markdown = "") {
  const lines = markdown.split(/\r?\n/);
  const html = [];
  let inList = false;

  for (const line of lines) {
    if (/^\s*-\s+/.test(line)) {
      if (!inList) {
        html.push("<ul>");
        inList = true;
      }
      html.push(`<li>${inline(escapeHtml(line.replace(/^\s*-\s+/, "")))}</li>`);
      continue;
    }
    if (inList) {
      html.push("</ul>");
      inList = false;
    }
    if (/^###\s+/.test(line)) html.push(`<h3>${inline(escapeHtml(line.replace(/^###\s+/, "")))}</h3>`);
    else if (/^##\s+/.test(line)) html.push(`<h2>${inline(escapeHtml(line.replace(/^##\s+/, "")))}</h2>`);
    else if (/^#\s+/.test(line)) html.push(`<h1>${inline(escapeHtml(line.replace(/^#\s+/, "")))}</h1>`);
    else if (line.trim()) html.push(`<p>${inline(escapeHtml(line))}</p>`);
  }

  if (inList) html.push("</ul>");
  return html.join("");
}

function inline(value) {
  return value
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}
