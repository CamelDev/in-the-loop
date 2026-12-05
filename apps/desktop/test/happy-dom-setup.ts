import { Window } from "happy-dom";

const happyWindow = new Window({ url: "http://localhost/" });

// happy-dom v21 nodes have huge internal symbol graphs (ownerDocument, caches,
// listeners). Without a custom inspector, Bun.inspect (used by expect() matchers
// on failure — including every retry inside waitFor()) serializes megabytes per
// assertion and can hang or truncate CI logs.
const inspectCustom = Symbol.for("nodejs.util.inspect.custom");

function formatDomNode(this: {
  nodeType?: number;
  nodeName?: string;
  tagName?: string;
  id?: string;
  className?: string;
  getAttribute?: (name: string) => string | null;
  textContent?: string | null;
}): string {
  if (this.nodeType === 1) {
    const tag = (this.tagName ?? this.nodeName ?? "element").toLowerCase();
    const id = this.id ? `#${this.id}` : "";
    const role = this.getAttribute?.("role");
    const roleAttr = role ? ` role="${role}"` : "";
    const cls =
      typeof this.className === "string" && this.className.trim()
        ? ` class="${this.className.trim()}"`
        : "";
    return `<${tag}${id}${roleAttr}${cls}>`;
  }
  if (this.nodeType === 3) {
    const text = (this.textContent ?? "").slice(0, 40);
    return `#text(${JSON.stringify(text)})`;
  }
  return `[${this.nodeName ?? "Node"}]`;
}

Object.defineProperty(happyWindow.Node.prototype, inspectCustom, {
  value: formatDomNode,
  configurable: true,
});
Object.defineProperty(Object.getPrototypeOf(happyWindow), inspectCustom, {
  value: () => "[HappyDOM Window]",
  configurable: true,
});
Object.defineProperty(happyWindow.Event.prototype, inspectCustom, {
  value(this: { type?: string }) {
    return `[Event ${this.type ?? ""}]`;
  },
  configurable: true,
});

const globals: Record<string, unknown> = {
  window: happyWindow,
  document: happyWindow.document,
  navigator: happyWindow.navigator,
  location: happyWindow.location,
  HTMLElement: happyWindow.HTMLElement,
  HTMLInputElement: happyWindow.HTMLInputElement,
  HTMLSelectElement: happyWindow.HTMLSelectElement,
  HTMLButtonElement: happyWindow.HTMLButtonElement,
  HTMLFormElement: happyWindow.HTMLFormElement,
  Element: happyWindow.Element,
  Node: happyWindow.Node,
  Text: happyWindow.Text,
  DocumentFragment: happyWindow.DocumentFragment,
  Event: happyWindow.Event,
  InputEvent: happyWindow.InputEvent,
  KeyboardEvent: happyWindow.KeyboardEvent,
  MouseEvent: happyWindow.MouseEvent,
  CustomEvent: happyWindow.CustomEvent,
  MutationObserver: happyWindow.MutationObserver,
  requestAnimationFrame: happyWindow.requestAnimationFrame.bind(happyWindow),
  cancelAnimationFrame: happyWindow.cancelAnimationFrame.bind(happyWindow),
  getComputedStyle: happyWindow.getComputedStyle.bind(happyWindow),
};

for (const [key, value] of Object.entries(globals)) {
  Object.defineProperty(globalThis, key, {
    value,
    configurable: true,
    writable: true,
  });
}
