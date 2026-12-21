// Just enough DOM to run the real app in Node and look at what it built.

class Node {
  constructor() {
    this.childNodes = [];
    this.parentNode = null;
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  appendChild(child) {
    if (!(child instanceof Node)) throw new TypeError(`appendChild got ${typeof child}`);
    child.parentNode?.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  removeChild(child) {
    this.childNodes.splice(this.childNodes.indexOf(child), 1);
    child.parentNode = null;
    return child;
  }
  get textContent() {
    return this.childNodes.map((c) => c.textContent).join('');
  }
  set textContent(value) {
    this.childNodes = [];
    this.appendChild(new Text(value));
  }
}

class Text extends Node {
  constructor(data) {
    super();
    this.data = String(data);
  }
  get textContent() {
    return this.data;
  }
}

export class Element extends Node {
  constructor(tag) {
    super();
    this.tagName = tag;
    this.attributes = {};
    this.listeners = {};
    this.style = {};
    this.hidden = false;
    this.classList = {
      names: new Set(),
      add: (n) => this.classList.names.add(n),
      remove: (n) => this.classList.names.delete(n),
      toggle: (n, on) => (on ? this.classList.names.add(n) : this.classList.names.delete(n)),
    };
  }
  set innerHTML(_) {
    throw new Error('innerHTML must never be used');
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  getAttribute(name) {
    return this.attributes[name] ?? null;
  }
  removeAttribute(name) {
    delete this.attributes[name];
  }
  addEventListener(type, fn) {
    (this.listeners[type] ??= []).push(fn);
  }
  get id() {
    return this.attributes.id ?? '';
  }
  get isConnected() {
    return true;
  }
  clientWidth = 1000;
  offsetWidth = 100;
  getBoundingClientRect() {
    return { left: 0, top: 0 };
  }
  scrollIntoView() {}
  focus() {
    document.activeElement = this;
  }
  blur() {
    document.activeElement = null;
  }
  closest() {
    return null;
  }
  click() {
    let node = this;
    const event = { target: this, preventDefault() {} };
    while (node) {
      for (const fn of node.listeners?.click ?? []) fn(event);
      node = node.parentNode;
    }
  }
  *walk() {
    for (const child of this.childNodes) {
      if (!(child instanceof Element)) continue;
      yield child;
      yield* child.walk();
    }
  }
  all(test) {
    return [...this.walk()].filter(test);
  }
  byClass(name) {
    return this.all((n) => (n.attributes.class ?? '').split(' ').includes(name));
  }
  querySelectorAll(selector) {
    const attr = /^\[([\w-]+)\]$/.exec(selector)?.[1];
    return attr ? this.all((n) => attr in n.attributes) : [];
  }
}

export function installDom(url) {
  const app = new Element('main');
  app.setAttribute('id', 'app');
  const toast = new Element('div');
  toast.setAttribute('id', 'toast');
  const listeners = {};
  const location = new URL(url);
  const clipboard = [];
  globalThis.document = {
    activeElement: null,
    body: new Element('body'),
    createElement: (tag) => new Element(tag),
    createElementNS: (_, tag) => new Element(tag),
    createTextNode: (text) => new Text(text),
    getElementById: (id) => (id === 'app' ? app : id === 'toast' ? toast : app.all((n) => n.id === id)[0] ?? null),
    querySelectorAll: () => [],
    querySelector: () => null,
  };
  const go = (_, __, path) => {
    location.href = new URL(path, location.href).href;
  };
  const storage = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)) },
  });
  globalThis.window = {
    confirm: () => true,
    location,
    history: { pushState: go, replaceState: go },
    addEventListener: (type, fn) => (listeners[type] ??= []).push(fn),
    scrollTo() {},
    getSelection: () => null,
  };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async (t) => clipboard.push(t) } } });
  globalThis.ResizeObserver = class {
    constructor(callback) {
      this.callback = callback;
    }
    observe() {
      this.callback();
    }
    disconnect() {}
  };
  const fire = (type, event = {}) => {
    for (const fn of listeners[type] ?? []) fn({ target: document.body, preventDefault() {}, ...event });
  };
  return {
    app,
    toast,
    location,
    clipboard,
    key: (key, target) => fire('keydown', { key, target: target ?? document.body }),
    paste: (text) => fire('paste', { clipboardData: { getData: () => text } }),
    setHash(hash) {
      location.hash = hash;
      fire('popstate');
    },
  };
}
