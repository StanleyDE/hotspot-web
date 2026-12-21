const SVG_NS = 'http://www.w3.org/2000/svg';
const PROPERTIES = new Set(['checked', 'disabled', 'open', 'selected', 'hidden', 'value']);

// The only way this app builds elements. Text always becomes a text node, never markup.
function build(node, attrs, children) {
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'className') node.setAttribute('class', value);
    else if (key === 'width%') node.style.width = `${Math.min(100, Math.max(0, value)).toFixed(2)}%`;
    else if (key === 'left%') node.style.left = `${Math.min(100, Math.max(0, value)).toFixed(2)}%`;
    else if (typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (PROPERTIES.has(key)) node[key] = value;
    else node.setAttribute(key, String(value));
  }
  append(node, children);
  return node;
}

function append(node, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) append(node, child);
    else node.appendChild(typeof child === 'object' ? child : document.createTextNode(String(child)));
  }
}

export const el = (tag, attrs, ...children) => build(document.createElement(tag), attrs, children);
export const svg = (tag, attrs, ...children) => build(document.createElementNS(SVG_NS, tag), attrs, children);

export function replace(node, ...children) {
  while (node.firstChild) node.removeChild(node.firstChild);
  append(node, children);
}

export function fmt(value, digits = 0) {
  if (value === null || value === undefined) return '–';
  return value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function signed(value, digits = 0) {
  if (value === null || value === undefined) return '–';
  const text = fmt(Math.abs(value), digits);
  if (Number(text.replaceAll(',', '')) === 0) return '0';
  return (value > 0 ? '+' : '−') + text;
}

export const plural = (n, one, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;
