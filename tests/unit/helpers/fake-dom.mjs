// A deliberately tiny DOM for unit-testing statement.js in Node without dependencies.
// It supports only what statement.js should use. Setting innerHTML/outerHTML or calling
// insertAdjacentHTML throws, so any accidental HTML parsing fails the tests.

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ESC[c]);

class FakeText {
  constructor(text) {
    this.nodeType = 3;
    this.data = String(text);
  }
  get textContent() {
    return this.data;
  }
  serialize() {
    return esc(this.data);
  }
}

class FakeElement {
  constructor(tag, doc) {
    this.nodeType = 1;
    this.tagName = String(tag).toUpperCase();
    this.ownerDocument = doc;
    this.children = [];
    this.attributes = new Map();
    this.style = {};
    doc.created.push(this);
  }
  get className() {
    return this.attributes.get('class') || '';
  }
  set className(v) {
    this.attributes.set('class', String(v));
  }
  setAttribute(k, v) {
    this.attributes.set(String(k), String(v));
  }
  getAttribute(k) {
    return this.attributes.has(k) ? this.attributes.get(k) : null;
  }
  appendChild(node) {
    this.children.push(node);
    return node;
  }
  append(...nodes) {
    nodes.forEach((n) => this.appendChild(typeof n === 'string' ? new FakeText(n) : n));
  }
  get textContent() {
    return this.children.map((c) => c.textContent).join('');
  }
  set textContent(v) {
    this.children = [new FakeText(v)];
  }
  set innerHTML(_) {
    throw new Error('innerHTML must not be used');
  }
  get innerHTML() {
    return this.children.map((c) => c.serialize()).join('');
  }
  set outerHTML(_) {
    throw new Error('outerHTML must not be used');
  }
  insertAdjacentHTML() {
    throw new Error('insertAdjacentHTML must not be used');
  }
  querySelectorAll(tag) {
    const out = [];
    const want = tag.toUpperCase();
    const walk = (n) => {
      for (const c of n.children || []) {
        if (c.nodeType === 1) {
          if (c.tagName === want) out.push(c);
          walk(c);
        }
      }
    };
    walk(this);
    return out;
  }
  serialize() {
    const attrs = [...this.attributes].map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
    const lower = this.tagName.toLowerCase();
    if (lower === 'br' || lower === 'img') return `<${lower}${attrs}>`;
    return `<${lower}${attrs}>${this.children.map((c) => c.serialize()).join('')}</${lower}>`;
  }
}

export function createFakeDocument() {
  const doc = {
    created: [],
    createElement: (tag) => new FakeElement(tag, doc),
    createTextNode: (text) => new FakeText(text),
  };
  return doc;
}
