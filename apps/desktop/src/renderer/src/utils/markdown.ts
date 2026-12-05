import MarkdownIt from "markdown-it";

const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
});

function isSafeHttpsUrl(raw: string | null): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!/^https:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

const defaultLinkOpen =
  md.renderer.rules.link_open ??
  ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

const defaultLinkClose =
  md.renderer.rules.link_close ??
  ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const token = tokens[idx];
  const href = token.attrGet("href");

  if (typeof href !== "string" || !isSafeHttpsUrl(href)) {
    let depth = 1;
    for (let i = idx + 1; i < tokens.length; i++) {
      if (tokens[i].type === "link_open") {
        depth++;
      } else if (tokens[i].type === "link_close") {
        depth--;
        if (depth === 0) {
          const prevMeta = (tokens[i].meta as Record<string, unknown> | null) ?? {};
          tokens[i].meta = { ...prevMeta, unsafeLink: true };
          break;
        }
      }
    }
    return '<span class="md-unsafe-link">';
  }

  token.attrSet("href", href.trim());
  token.attrSet("target", "_blank");
  token.attrSet("rel", "noopener noreferrer");
  return defaultLinkOpen(tokens, idx, options, env, self);
};

md.renderer.rules.link_close = (tokens, idx, options, env, self) => {
  const meta = tokens[idx].meta as { unsafeLink?: boolean } | null;
  if (meta?.unsafeLink) {
    return "</span>";
  }
  return defaultLinkClose(tokens, idx, options, env, self);
};

/** Renders Markdown to safe HTML with raw HTML disabled and only `https:` links allowed. */
export function renderSafeMarkdown(source: string): string {
  return md.render(source);
}
