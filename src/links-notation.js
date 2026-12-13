/**
 * Links Notation support for configuration files.
 *
 * Links Notation is the portable, human-readable text format of the
 * associative technology stack (see
 * [associative-tech-stack](https://github.com/link-assistant/formal-ai/blob/main/docs/associative-tech-stack.md)).
 * This module reads and writes the indented object subset used for gateway
 * configuration, so a deployment can be described in Links Notation instead
 * of JSON. The reader accepts the indented document shape emitted by
 * `lino-objects-codec`; the writer emits the same shape with this package's
 * quoting rules.
 *
 * No runtime dependency is required: the format is small and the gateway only
 * needs objects, arrays, strings, numbers, booleans, and null.
 */

const MAX_DEPTH = 32;
const COMMENT = '#';
const EMPTY_ARRAY = '()';
const SECTION = /^([^\s:]+):\s*$/;
const NUMBER = /^-?\d+(?:\.\d+)?$/;
const SAFE_TOKEN = /^[A-Za-z0-9._~!*#-]+$/;

function quote(value) {
  if (value === '') {
    return "''";
  }
  if (SAFE_TOKEN.test(value) && !NUMBER.test(value)) {
    return value;
  }
  return `'${value}'`;
}

function scalar(token) {
  if (token === 'true') {
    return true;
  }
  if (token === 'false') {
    return false;
  }
  if (token === 'null') {
    return null;
  }
  if (NUMBER.test(token)) {
    return Number(token);
  }
  return token;
}

function unquote(token) {
  return token.slice(1, -1);
}

function isQuoted(token) {
  const first = token[0];
  return (first === "'" || first === '"') && token.endsWith(first);
}

function splitAt(body) {
  let quoted;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (quoted) {
      if (char === quoted) {
        quoted = undefined;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quoted = char;
      continue;
    }
    if (char === ' ') {
      return index;
    }
  }
  return -1;
}

function readSections(text, path) {
  const sections = new Map();
  let current;
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith(COMMENT)) {
      continue;
    }
    const section = SECTION.exec(trimmed);
    if (section && line.trimStart() === trimmed) {
      if (sections.has(section[1])) {
        throw new Error(`${path}: duplicate link "${section[1]}"`);
      }
      current = { id: section[1], entries: [], keyed: false };
      sections.set(section[1], current);
      continue;
    }
    if (!current) {
      throw new Error(`${path}: line ${index + 1} is outside any link`);
    }
    const body = trimmed.startsWith(COMMENT) ? '' : trimmed;
    if (body === '') {
      continue;
    }
    const space = splitAt(body);
    if (space === -1) {
      if (current.keyed) {
        throw new Error(
          `${path}: link "${current.id}" mixes keyed and unkeyed entries`
        );
      }
      current.entries.push({ token: body });
      continue;
    }
    current.keyed = true;
    current.entries.push({
      key: body.slice(0, space),
      token: body.slice(space + 1).trim(),
    });
  }
  return sections;
}

function resolveToken(token, sections, path, depth, expected) {
  if (token === EMPTY_ARRAY) {
    return [];
  }
  if (depth > MAX_DEPTH) {
    throw new Error(`${path}: links nest deeper than ${MAX_DEPTH} levels`);
  }
  if (sections.has(token)) {
    return resolveSection(token, sections, path, depth + 1, expected);
  }
  if (isQuoted(token)) {
    return unquote(token);
  }
  return scalar(token);
}

function resolveSection(id, sections, path, depth, expected) {
  const section = sections.get(id);
  if (
    !section.keyed &&
    section.entries.length === 1 &&
    section.entries[0].token === EMPTY_ARRAY
  ) {
    return [];
  }
  const resolved = section.entries.map((entry) => [
    entry.key,
    resolveToken(
      entry.token,
      sections,
      path,
      depth + 1,
      entry.key === undefined ? 'array' : 'object'
    ),
  ]);
  if (section.keyed) {
    const object = {};
    for (const [key, value] of resolved) {
      object[key] = value;
    }
    return object;
  }
  if (resolved.length === 0) {
    return expected === 'object' ? {} : [];
  }
  return resolved.map((entry) => entry[1]);
}

function sanitizeKey(key) {
  const safe = String(key).replace(/[^A-Za-z0-9_.-]/g, '_');
  return safe === '' ? '_' : safe;
}

function isNode(value) {
  return value !== null && typeof value === 'object';
}

function collect(id, value, sections) {
  if (!isNode(value)) {
    throw new TypeError('links must be objects or arrays');
  }
  const pending = [];
  const lines = buildLines(id, value, pending);
  sections.push({ id, lines });
  sections.push(...pending);
}

function buildLines(id, value, pending) {
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return [EMPTY_ARRAY];
    }
    return value.map((item, index) => {
      const childId = linkId(id, index);
      if (!isNode(item)) {
        return formatScalar(item);
      }
      collect(childId, item, pending);
      return childId;
    });
  }
  return Object.entries(value).map(([key, child]) => {
    const childId = linkId(id, key);
    if (!isNode(child)) {
      return `${sanitizeKey(key)} ${formatScalar(child)}`;
    }
    collect(childId, child, pending);
    return `${sanitizeKey(key)} ${childId}`;
  });
}

function formatScalar(value) {
  if (typeof value === 'string') {
    return quote(value);
  }
  return String(value);
}

function linkId(parent, key) {
  return `${parent}_${String(key).replace(/[^A-Za-z0-9_]/g, '_')}`;
}

/**
 * Parse an indented Links Notation document into plain JavaScript values.
 *
 * @param {string} text - Document text
 * @param {string} [path] - File name used in error messages
 * @returns {unknown} First link of the document
 */
export function parseLinksNotation(text, path = 'config') {
  if (typeof text !== 'string') {
    throw new TypeError('Links Notation text must be a string');
  }
  const sections = readSections(text, path);
  if (sections.size === 0) {
    return null;
  }
  return resolveSection([...sections.keys()][0], sections, path, 0);
}

/**
 * Format a JavaScript value as an indented Links Notation document.
 *
 * @param {unknown} value - Object, array, or scalar to format
 * @param {object} [options]
 * @param {string} [options.id] - Identifier of the root link
 * @returns {string} Document text
 */
export function formatLinksNotation(value, { id = 'root' } = {}) {
  if (typeof id !== 'string' || id === '') {
    throw new TypeError('id must be a non-empty string');
  }
  const sections = [];
  collect(id, value, sections);
  return sections
    .map((section) =>
      section.lines.length === 0
        ? `${section.id}:`
        : [`${section.id}:`, ...section.lines].join('\n')
    )
    .join('\n\n')
    .concat('\n');
}
