/**
 * A2UI JSON Pointer (RFC 6901) & Safe Path Resolver
 * Includes prototype pollution security defenses
 */

const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const RESERVED_UI_STATE_SUFFIXES = ['u', 'filter', 'playing', 'open', 'dismissed', 'hidden'];
const RESERVED_UI_SUFFIX_PATTERN = new RegExp(
  `_(${RESERVED_UI_STATE_SUFFIXES.map((s) => (s === 'u' ? 'u' : `${s}$`)).join('|')})`,
  'g'
);

/**
 * Escapes reserved uiState suffixes so component IDs never collide with sibling suffix slots.
 */
function escapeUiStateSuffix(raw) {
  return String(raw == null ? 'def' : raw).replace(RESERVED_UI_SUFFIX_PATTERN, (_, s) => `_u${s}`);
}

const NUMERIC_KEY_RE = /^\d+$/;
const PLAIN_ALNUM_RE = /^[a-zA-Z0-9]+$/;

/**
 * Injective, collision-free uiKey encoder safe for WeChat setData property paths.
 */
function encodeUiKey(id) {
  if (typeof id === 'string' && PLAIN_ALNUM_RE.test(id)) {
    return id;
  }
  return escapeUiStateSuffix(id)
    .replace(/[^a-zA-Z0-9_]/g, (ch) => `_u${ch.charCodeAt(0).toString(16)}_`);
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * Parse JSON Pointer path into segments array
 * RFC 6901: ~1 -> /, ~0 -> ~
 */
function parsePointer(path) {
  if (path == null) return [];
  if (typeof path !== 'string') return [];
  if (path === '' || path === '/') return [];

  const clean = path.startsWith('/') ? path.slice(1) : path;
  if (clean.indexOf('/') === -1) {
    return [clean.indexOf('~') === -1 ? clean : clean.replace(/~1/g, '/').replace(/~0/g, '~')];
  }
  if (clean.indexOf('~') === -1) {
    return clean.split('/');
  }
  return clean.split('/').map((seg) => seg.replace(/~1/g, '/').replace(/~0/g, '~'));
}

/**
 * Assemble segments array into absolute JSON Pointer path
 * RFC 6901: ~ -> ~0, / -> ~1
 */
function toPointer(segments) {
  if (!segments || !Array.isArray(segments) || segments.length === 0) return '/';
  return (
    '/' +
    segments
      .map((seg) => {
        return String(seg).replace(/~/g, '~0').replace(/\//g, '~1');
      })
      .join('/')
  );
}

/**
 * Safely get value along path, preventing prototype pollution
 */
function getIn(root, segments) {
  if (root == null) return undefined;
  if (!segments || segments.length === 0) return root;

  let current = root;
  for (const seg of segments) {
    if (current == null || typeof current !== 'object') return undefined;
    if (FORBIDDEN_KEYS.has(seg)) return undefined;
    if (!hasOwn(current, seg)) return undefined;
    current = current[seg];
  }
  return current;
}

function sanitizeObject(val) {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return val;
  const safe = {};
  for (const [k, v] of Object.entries(val)) {
    if (!FORBIDDEN_KEYS.has(k)) {
      safe[k] = v;
    }
  }
  return safe;
}

/**
 * Safely set value along path, returning new or modified root
 * - Supports root replacement (segs.length === 0)
 * - Supports null to delete property
 * - Supports array index and '-' append
 * - Blocks prototype pollution
 */
function setIn(root, segments, value) {
  if (segments && segments.some((k) => FORBIDDEN_KEYS.has(k))) {
    throw new Error('SECURITY_ERROR: Forbidden property in path');
  }

  // Root path replacement with prototype pollution filtering
  if (!segments || segments.length === 0) {
    return value == null ? {} : sanitizeObject(value);
  }

  let current = root == null || typeof root !== 'object' ? {} : root;
  const result = current;

  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i];
    const nextSeg = segments[i + 1];

    if (Array.isArray(current) && seg === '-') {
      const nextContainer = /^\d+$/.test(nextSeg) || nextSeg === '-' ? [] : {};
      current.push(nextContainer);
      current = nextContainer;
      continue;
    }

    if (current[seg] == null || typeof current[seg] !== 'object') {
      current[seg] = /^\d+$/.test(nextSeg) || nextSeg === '-' ? [] : {};
    }
    current = current[seg];
  }

  const lastSeg = segments[segments.length - 1];

  if (Array.isArray(current)) {
    if (lastSeg === '-') {
      if (value !== null && value !== undefined) {
        current.push(sanitizeObject(value));
      }
    } else if (/^(?:0|[1-9]\d*)$/.test(lastSeg)) {
      const idx = Number(lastSeg);
      if (value === null) {
        current.splice(idx, 1);
      } else {
        current[idx] = sanitizeObject(value);
      }
    }
  } else if (typeof current === 'object' && current !== null) {
    if (value === null) {
      delete current[lastSeg];
    } else {
      current[lastSeg] = sanitizeObject(value);
    }
  }

  return result;
}

/**
 * Resolve final segments array according to current scope
 */
function resolveSegs(path, scope) {
  if (typeof path !== 'string') return [];
  if (path.startsWith('/')) {
    return parsePointer(path);
  }
  if (
    scope &&
    scope.base &&
    Array.isArray(scope.base) &&
    path !== '' &&
    path !== '.' &&
    path !== '..' &&
    path.indexOf('/') === -1 &&
    path.indexOf('~') === -1 &&
    !scope.base.includes('.') &&
    !scope.base.includes('..')
  ) {
    return scope.base.concat(path);
  }
  // Relative path
  const relSegs = parsePointer(path);
  if (scope && scope.base && Array.isArray(scope.base)) {
    const combined = scope.base.concat(relSegs);
    const resolved = [];
    for (const seg of combined) {
      if (seg === '..') {
        if (resolved.length > 0) resolved.pop();
      } else if (seg !== '.') {
        resolved.push(seg);
      }
    }
    return resolved;
  }
  return relSegs;
}

/**
 * Convert JSON Pointer or segments array to WeChat MiniProgram setData property path
 * e.g. ['children', 0, 'value'] -> 'children[0].value'
 */
function toPropertyPath(pathOrSegs, rootPrefix = '') {
  const segs = Array.isArray(pathOrSegs) ? pathOrSegs : parsePointer(pathOrSegs);
  let result = rootPrefix;
  for (const seg of segs) {
    const isNum = /^\d+$/.test(seg);
    if (isNum) {
      result = result ? `${result}[${seg}]` : `[${seg}]`;
    } else {
      result = result ? `${result}.${seg}` : seg;
    }
  }
  return result;
}

/**
 * Fast shallow object comparison
 */
function isShallowEqual(objA, objB) {
  if (objA === objB) return true;
  if (!objA || !objB || typeof objA !== 'object' || typeof objB !== 'object') return false;

  const isArrA = Array.isArray(objA);
  const isArrB = Array.isArray(objB);
  if (isArrA !== isArrB) return false;

  if (isArrA) {
    if (objA.length !== objB.length) return false;
    for (let i = 0; i < objA.length; i++) {
      if (objA[i] !== objB[i]) return false;
    }
    return true;
  }

  const keysA = Object.keys(objA);
  const keysB = Object.keys(objB);
  if (keysA.length !== keysB.length) return false;

  for (let i = 0; i < keysA.length; i++) {
    const key = keysA[i];
    if (!Object.prototype.hasOwnProperty.call(objB, key) || objA[key] !== objB[key]) {
      return false;
    }
  }
  return true;
}

/**
 * Fast deep object comparison (avoids frequent JSON.stringify overhead)
 */
function isDeepEqual(a, b, maxDepth = 5) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;

  const isArrA = Array.isArray(a);
  const isArrB = Array.isArray(b);
  if (isArrA !== isArrB) return false;

  if (maxDepth <= 0) {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch (_) {
      return false;
    }
  }

  if (isArrA) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i] && !isDeepEqual(a[i], b[i], maxDepth - 1)) {
        return false;
      }
    }
    return true;
  }

  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;

  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i];
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    const valA = a[k];
    const valB = b[k];
    if (valA !== valB && !isDeepEqual(valA, valB, maxDepth - 1)) {
      return false;
    }
  }
  return true;
}

function appendKeyPath(rootPrefix, key) {
  if (NUMERIC_KEY_RE.test(key)) {
    return rootPrefix ? `${rootPrefix}[${key}]` : `[${key}]`;
  }
  return rootPrefix ? `${rootPrefix}.${key}` : key;
}

function appendChildIndexPath(rootPrefix, index) {
  return rootPrefix ? `${rootPrefix}.children[${index}]` : `children[${index}]`;
}

function diffTreeProperty(key, oldTree, newTree, rootPrefix, options, patches, activeId) {
  if (key === 'children') {
    const oldChildren = oldTree.children || [];
    const newChildren = newTree.children || [];
    if (!Array.isArray(oldChildren) || !Array.isArray(newChildren)) {
      patches[appendKeyPath(rootPrefix, 'children')] = newChildren;
    } else if (oldChildren.length === newChildren.length) {
      for (let i = 0; i < newChildren.length; i++) {
        computeTreePatches(
          oldChildren[i],
          newChildren[i],
          appendChildIndexPath(rootPrefix, i),
          options,
          patches
        );
      }
    } else if (newChildren.length > oldChildren.length && oldChildren.length > 0) {
      const oldLen = oldChildren.length;
      let prefixMatches = true;
      for (let i = 0; i < oldLen; i++) {
        const oChild = oldChildren[i];
        const nChild = newChildren[i];
        const oId = (oChild && typeof oChild === 'object') ? oChild.id : oChild;
        const nId = (nChild && typeof nChild === 'object') ? nChild.id : nChild;
        if (oId !== nId || oId === undefined) {
          prefixMatches = false;
          break;
        }
      }

      if (prefixMatches) {
        // Deep diff on prefix children
        for (let i = 0; i < oldLen; i++) {
          computeTreePatches(
            oldChildren[i],
            newChildren[i],
            appendChildIndexPath(rootPrefix, i),
            options,
            patches
          );
        }
        // Transmit only incremental index patches
        for (let i = oldLen; i < newChildren.length; i++) {
          patches[appendChildIndexPath(rootPrefix, i)] = newChildren[i];
        }
      } else {
        patches[appendKeyPath(rootPrefix, 'children')] = newChildren;
      }
    } else {
      patches[appendKeyPath(rootPrefix, 'children')] = newChildren;
    }
    return;
  }

  if (
    (key === 'triggerNode' || key === 'contentNode') &&
    oldTree[key] &&
    newTree[key] &&
    typeof oldTree[key] === 'object' &&
    typeof newTree[key] === 'object'
  ) {
    computeTreePatches(
      oldTree[key],
      newTree[key],
      appendKeyPath(rootPrefix, key),
      options,
      patches
    );
    return;
  }

  // Intercept controlled text input value writes to avoid cursor jumping,
  // while allowing non-text controls (Switch, ChoicePicker, Chips, Slider, etc.) and programmatic resets.
  if (
    activeId &&
    (newTree.id === activeId || newTree.sourceId === activeId) &&
    (newTree.component === 'TextField' || newTree.component === 'Search') &&
    key === 'value' &&
    !options.forceValueUpdate
  ) {
    return;
  }

  const oldVal = oldTree[key];
  const newVal = newTree[key];

  if (typeof newVal === 'object' && newVal !== null && typeof oldVal === 'object' && oldVal !== null) {
    if (!isDeepEqual(oldVal, newVal)) {
      patches[appendKeyPath(rootPrefix, key)] = newVal;
    }
  } else if (oldVal !== newVal) {
    let patchVal = newVal;
    if (patchVal === undefined) {
      if (typeof oldVal === 'boolean' || key === 'disabled') {
        patchVal = false;
      } else if (typeof oldVal === 'string' || key === 'validationError') {
        patchVal = '';
      } else if (Array.isArray(oldVal)) {
        patchVal = [];
      } else {
        patchVal = null;
      }
    }
    patches[appendKeyPath(rootPrefix, key)] = patchVal;
  }
}

/**
 * Recursively compute differential patches between old and new render trees
 * Designed specifically for targeted WeChat MiniProgram setData updates:
 * - Intercepts controlled input (activeComponentId) value writes to prevent cursor jumping
 * - Supports granular property-level path updates (validationError, disabled, displayLabel, etc.)
 * - Optimizes array incremental patches, avoiding redundant full children array transfers
 * - Pure function design without in-place mutation of oldTree
 */
function computeTreePatches(oldTree, newTree, rootPrefix = 'localRenderTree', options = {}, patches = {}) {
  if (oldTree === newTree) return patches;
  if (!oldTree || !newTree || typeof oldTree !== 'object' || typeof newTree !== 'object') {
    patches[rootPrefix] = newTree !== undefined ? newTree : null;
    return patches;
  }
  if (oldTree.component !== newTree.component || oldTree.id !== newTree.id) {
    patches[rootPrefix] = newTree;
    return patches;
  }

  const activeId = options.activeComponentId;
  const oldKeys = Object.keys(oldTree);
  for (let i = 0; i < oldKeys.length; i++) {
    diffTreeProperty(oldKeys[i], oldTree, newTree, rootPrefix, options, patches, activeId);
  }
  const newKeys = Object.keys(newTree);
  for (let i = 0; i < newKeys.length; i++) {
    const key = newKeys[i];
    if (!hasOwn(oldTree, key)) {
      diffTreeProperty(key, oldTree, newTree, rootPrefix, options, patches, activeId);
    }
  }

  return patches;
}

module.exports = {
  FORBIDDEN_KEYS,
  escapeUiStateSuffix,
  encodeUiKey,
  parsePointer,
  toPointer,
  getIn,
  setIn,
  resolveSegs,
  toPropertyPath,
  isShallowEqual,
  isDeepEqual,
  computeTreePatches,
};
