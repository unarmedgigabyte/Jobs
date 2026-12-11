/**
 * Lightweight deterministic synthetic DOM fixture builder for Node 24 unit tests.
 * Supports querySelector/querySelectorAll (id, tag, class, attribute selectors,
 * comma lists, descendant combinators), Shadow DOM (`shadowRoot`), same-origin &
 * cross-origin `<iframe>`, React-like controlled value property tracking, event
 * dispatch (`input`, `change`, `blur`, `click`, `focus`, `keydown`, `keyup`),
 * `DataTransfer` / `File` mocks, and submit button click spies.
 */

export interface MockEvent {
  type: string;
  bubbles: boolean;
  cancelable: boolean;
  key?: string;
  detail?: unknown;
}

export class MockElement {
  tagName: string;
  id = "";
  name = "";
  type = "";
  placeholder = "";
  autocomplete = "";
  required = false;
  disabled = false;
  checked = false;
  hidden = false;
  isContentEditable = false;
  maxLength = -1;
  textContent = "";
  innerText = "";
  className = "";
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  children: MockElement[] = [];
  parentElement: MockElement | null = null;
  shadowRoot: MockShadowRoot | null = null;
  options: MockElement[] = [];
  files: Array<{ name: string; type?: string; size?: number }> = [];
  contentDocument: MockDocument | null = null;
  crossOrigin = false;

  // Tracking hooks for assertions
  events: MockEvent[] = [];
  listeners = new Map<string, Array<(evt: MockEvent) => void>>();
  clickCount = 0;
  submitCount = 0;
  nativeSetterUsed = false;
  rejectFilesAssignment = false;

  private _value = "";

  constructor(tagName: string, attrs: Record<string, unknown> = {}) {
    this.tagName = tagName.toUpperCase();
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null) continue;
      if (k === "id") {
        this.id = String(v);
        this.attributes.set("id", this.id);
      } else if (k === "name") {
        this.name = String(v);
        this.attributes.set("name", this.name);
      } else if (k === "type") {
        this.type = String(v);
        this.attributes.set("type", this.type);
      } else if (k === "placeholder") {
        this.placeholder = String(v);
        this.attributes.set("placeholder", this.placeholder);
      } else if (k === "autocomplete") {
        this.autocomplete = String(v);
        this.attributes.set("autocomplete", this.autocomplete);
      } else if (k === "value") {
        this._value = String(v);
        this.attributes.set("value", this._value);
      } else if (k === "textContent") {
        this.textContent = String(v);
        this.innerText = String(v);
      } else if (k === "class" || k === "className") {
        this.className = String(v);
        this.attributes.set("class", this.className);
      } else if (k === "required") {
        this.required = Boolean(v);
        if (this.required) this.attributes.set("required", "");
      } else if (k === "disabled") {
        this.disabled = Boolean(v);
        if (this.disabled) this.attributes.set("disabled", "");
      } else if (k === "checked") {
        this.checked = Boolean(v);
      } else if (k === "hidden") {
        this.hidden = Boolean(v);
        if (this.hidden) this.attributes.set("hidden", "");
      } else if (k === "contenteditable") {
        this.isContentEditable = v === true || v === "true";
        this.attributes.set("contenteditable", String(v));
      } else if (k === "maxLength" || k === "maxlength") {
        this.maxLength = Number(v);
        this.attributes.set("maxlength", String(v));
      } else if (k === "files" && Array.isArray(v)) {
        this.files = v as Array<{ name: string; type?: string; size?: number }>;
      } else if (k === "rejectFilesAssignment") {
        this.rejectFilesAssignment = Boolean(v);
      } else if (k === "crossOrigin") {
        this.crossOrigin = Boolean(v);
      } else {
        this.attributes.set(k, String(v));
      }
    }

    if (this.tagName === "IFRAME" && this.crossOrigin) {
      Object.defineProperty(this, "contentDocument", {
        get() {
          throw new Error("SecurityError: Blocked a frame with origin from accessing a cross-origin frame.");
        },
      });
    }

    if (this.rejectFilesAssignment) {
      let storedFiles = this.files;
      Object.defineProperty(this, "files", {
        get() {
          return storedFiles;
        },
        set() {
          // Simulates ATS/browser rejecting programmatic DataTransfer file injection
          storedFiles = [];
        },
      });
    }
  }

  get value(): string {
    return this._value;
  }

  set value(next: string) {
    this._value = String(next ?? "");
  }

  get previousElementSibling(): MockElement | null {
    if (!this.parentElement) return null;
    const idx = this.parentElement.children.indexOf(this);
    return idx > 0 ? this.parentElement.children[idx - 1] : null;
  }

  appendChild(child: MockElement): MockElement {
    child.parentElement = this;
    this.children.push(child);
    if (this.tagName === "SELECT" && child.tagName === "OPTION") {
      this.options.push(child);
    }
    return child;
  }

  removeChild(child: MockElement): MockElement {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parentElement = null;
    }
    return child;
  }

  attachShadow(): MockShadowRoot {
    this.shadowRoot = new MockShadowRoot(this);
    return this.shadowRoot;
  }

  getAttribute(name: string): string | null {
    if (name === "id") return this.id || null;
    if (name === "name") return this.name || null;
    if (name === "type") return this.type || null;
    if (name === "placeholder") return this.placeholder || null;
    if (name === "autocomplete") return this.autocomplete || null;
    if (name === "class") return this.className || null;
    return this.attributes.has(name) ? this.attributes.get(name)! : null;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
    if (name === "id") this.id = String(value);
    if (name === "name") this.name = String(value);
    if (name === "class") this.className = String(value);
    if (name === "hidden") this.hidden = true;
    if (name.startsWith("data-")) {
      const camel = name
        .slice(5)
        .replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      this.dataset[camel] = String(value);
    }
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
    if (name === "hidden") this.hidden = false;
    if (name.startsWith("data-")) {
      const camel = name
        .slice(5)
        .replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      delete this.dataset[camel];
    }
  }

  hasAttribute(name: string): boolean {
    return this.getAttribute(name) !== null;
  }

  get classList() {
    return {
      contains: (cls: string) =>
        this.className.split(/\s+/).filter(Boolean).includes(cls),
      add: (cls: string) => {
        const list = new Set(this.className.split(/\s+/).filter(Boolean));
        list.add(cls);
        this.className = [...list].join(" ");
        this.attributes.set("class", this.className);
      },
      remove: (cls: string) => {
        const list = new Set(this.className.split(/\s+/).filter(Boolean));
        list.delete(cls);
        this.className = [...list].join(" ");
        this.attributes.set("class", this.className);
      },
    };
  }

  get fullText(): string {
    if (this.children.length === 0) return this.textContent || "";
    const parts = [this.textContent, ...this.children.map((c) => c.fullText)].filter(Boolean);
    return parts.join(" ").trim();
  }

  matches(selector: string): boolean {
    return matchesSelectorList(this, selector);
  }

  closest(selector: string): MockElement | null {
    let cur: MockElement | null = this;
    while (cur) {
      if (matchesSelectorList(cur, selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selector: string): MockElement[] {
    const out: MockElement[] = [];
    const visit = (node: MockElement) => {
      for (const child of node.children) {
        if (matchesSelectorList(child, selector)) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }

  querySelector(selector: string): MockElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  addEventListener(type: string, cb: (evt: MockEvent) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(cb);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, cb: (evt: MockEvent) => void): void {
    const list = this.listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(cb);
    if (idx >= 0) list.splice(idx, 1);
  }

  dispatchEvent(evt: MockEvent): boolean {
    const normalized: MockEvent = {
      type: evt.type,
      bubbles: Boolean(evt.bubbles),
      cancelable: Boolean(evt.cancelable),
      key: evt.key,
      ...(evt.detail !== undefined ? { detail: evt.detail } : {}),
    };
    this.events.push(normalized);
    const list = this.listeners.get(normalized.type) ?? [];
    for (const cb of [...list]) cb(normalized);
    if (normalized.bubbles && this.parentElement) {
      this.parentElement.dispatchEvent(normalized);
    }
    return true;
  }

  focus(): void {
    this.dispatchEvent({ type: "focus", bubbles: false, cancelable: false });
  }

  blur(): void {
    this.dispatchEvent({ type: "blur", bubbles: false, cancelable: false });
  }

  click(): void {
    this.clickCount += 1;
    if (this.tagName === "INPUT" && this.type === "checkbox") {
      this.checked = !this.checked;
    } else if (this.tagName === "INPUT" && this.type === "radio") {
      this.checked = true;
    }
    this.dispatchEvent({ type: "click", bubbles: true, cancelable: true });
  }

  submit(): void {
    this.submitCount += 1;
  }
}

/**
 * Simulates a React-controlled input whose instance-level `.value` setter is
 * shadowed/swallowed unless the caller invokes the prototype native setter
 * (`Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set`).
 */
export class MockReactInput extends MockElement {
  reactStateValue = "";

  constructor(tagName = "input", attrs: Record<string, unknown> = {}) {
    super(tagName, attrs);
    this.reactStateValue = String(attrs.value ?? "");

    // Shadow instance property so plain `el.value = x` does NOT trigger nativeSetterUsed
    let instanceShadow = this.reactStateValue;
    Object.defineProperty(this, "value", {
      configurable: true,
      enumerable: true,
      get() {
        return instanceShadow;
      },
      set(next: string) {
        instanceShadow = String(next ?? "");
      },
    });
  }
}

// Install prototype descriptor on MockReactInput.prototype so native setter lookup works
Object.defineProperty(MockReactInput.prototype, "value", {
  configurable: true,
  enumerable: true,
  get() {
    return this.reactStateValue;
  },
  set(next: string) {
    this.nativeSetterUsed = true;
    this.reactStateValue = String(next ?? "");
    // Sync shadowed instance value as well
    const own = Object.getOwnPropertyDescriptor(this, "value");
    if (own && typeof own.set === "function") {
      own.set.call(this, this.reactStateValue);
    }
  },
});

export class MockShadowRoot {
  host: MockElement;
  children: MockElement[] = [];

  constructor(host: MockElement) {
    this.host = host;
  }

  appendChild(child: MockElement): MockElement {
    child.parentElement = null;
    this.children.push(child);
    return child;
  }

  querySelectorAll(selector: string): MockElement[] {
    const out: MockElement[] = [];
    const visit = (nodes: MockElement[]) => {
      for (const node of nodes) {
        if (matchesSelectorList(node, selector)) out.push(node);
        visit(node.children);
      }
    };
    visit(this.children);
    return out;
  }

  querySelector(selector: string): MockElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

export class MockDocument {
  location: { href: string; hostname: string; pathname: string; hash: string };
  title = "";
  body: MockElement;
  documentElement: MockElement;

  constructor(url = "https://example.com/apply") {
    const parsed = new URL(url);
    this.location = {
      href: parsed.href,
      hostname: parsed.hostname,
      pathname: parsed.pathname,
      hash: parsed.hash,
    };
    this.documentElement = new MockElement("html");
    this.body = new MockElement("body");
    this.documentElement.appendChild(this.body);
  }

  setUrl(url: string): void {
    const parsed = new URL(url);
    this.location.href = parsed.href;
    this.location.hostname = parsed.hostname;
    this.location.pathname = parsed.pathname;
    this.location.hash = parsed.hash;
  }

  createElement(tag: string): MockElement {
    return new MockElement(tag);
  }

  getElementById(id: string): MockElement | null {
    return this.querySelector(`#${id}`);
  }

  querySelectorAll(selector: string): MockElement[] {
    return this.body.querySelectorAll(selector);
  }

  querySelector(selector: string): MockElement | null {
    return this.body.querySelector(selector);
  }
}

function matchesSelectorList(el: MockElement, selectorList: string): boolean {
  const parts = selectorList
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.some((sel) => matchesCompoundChain(el, sel));
}

function matchesCompoundChain(el: MockElement, selector: string): boolean {
  const tokens = selector.trim().split(/\s+/);
  if (tokens.length === 1) return matchesSimple(el, tokens[0]);
  const last = tokens[tokens.length - 1];
  if (!matchesSimple(el, last)) return false;
  let ancestor = el.parentElement;
  let idx = tokens.length - 2;
  while (ancestor && idx >= 0) {
    if (matchesSimple(ancestor, tokens[idx])) {
      idx -= 1;
    }
    ancestor = ancestor.parentElement;
  }
  return idx < 0;
}

function matchesSimple(el: MockElement, simple: string): boolean {
  if (simple === "*") return true;

  let remaining = simple;

  // Attribute selectors: [attr], [attr="val"], [attr*="val"], [attr^="val"]
  const attrRegex = /\[([a-zA-Z0-9_-]+)(?:(\^|\*|\$)?=["']?([^"'\]]*)["']?)?\]/g;
  const attrs: Array<{ name: string; op?: string; val?: string }> = [];
  remaining = remaining.replace(attrRegex, (_, name: string, op?: string, val?: string) => {
    attrs.push({ name, op, val });
    return "";
  });

  // Tag, #id, .class
  const tagMatch = remaining.match(/^[a-zA-Z0-9_-]+/);
  if (tagMatch) {
    if (el.tagName.toLowerCase() !== tagMatch[0].toLowerCase()) return false;
    remaining = remaining.slice(tagMatch[0].length);
  }

  const idMatches = remaining.match(/#[a-zA-Z0-9_\\-]+/g) ?? [];
  for (const m of idMatches) {
    const expected = m.slice(1).replace(/\\/g, "");
    if (el.id !== expected) return false;
  }

  const classMatches = remaining.match(/\.[a-zA-Z0-9_-]+/g) ?? [];
  for (const m of classMatches) {
    const cls = m.slice(1);
    if (!el.classList.contains(cls)) return false;
  }

  for (const attr of attrs) {
    const actual = el.getAttribute(attr.name);
    if (actual === null) return false;
    if (attr.val !== undefined) {
      if (!attr.op && actual !== attr.val) return false;
      if (attr.op === "*" && !actual.toLowerCase().includes(attr.val.toLowerCase())) return false;
      if (attr.op === "^" && !actual.startsWith(attr.val)) return false;
      if (attr.op === "$" && !actual.endsWith(attr.val)) return false;
    }
  }

  return true;
}

export function el(
  tag: string,
  attrs: Record<string, unknown> = {},
  children: MockElement[] = []
): MockElement {
  const node = new MockElement(tag, attrs);
  for (const child of children) node.appendChild(child);
  return node;
}

export function createMockDataTransferCtor() {
  return class MockDataTransfer {
    private _files: Array<{ name: string; type?: string; size?: number }> = [];
    items = {
      add: (file: { name: string; type?: string; size?: number }) => {
        this._files.push(file);
      },
    };
    get files() {
      return [...this._files];
    }
  };
}

export function createMockFileCtor() {
  return class MockFile {
    name: string;
    type: string;
    size: number;
    constructor(parts: unknown[], filename: string, opts?: { type?: string }) {
      this.name = filename;
      this.type = opts?.type ?? "application/pdf";
      this.size = parts.reduce<number>((sum, p) => {
        if (p instanceof Uint8Array) return sum + p.byteLength;
        if (typeof p === "string") return sum + p.length;
        return sum;
      }, 0);
    }
  };
}
