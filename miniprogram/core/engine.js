/**
 * A2UI Engine for WeChat MiniProgram
 * Protocol parsing engine and state machine (A2UI v1.0 specification)
 * Prototype pollution protection, DAG depth guard, scoped path tracking, standard Action message reporting
 */

const {
  A2UI_VERSION,
  A2UI_MIME_TYPE,
  DEFAULT_CATALOG_ID,
  BUILTIN_BASIC_CATALOG,
  extractTemplateFunctionNames,
  isPathBinding,
  isFunctionCall,
  resolveValue,
  resolveDeep,
  coerceDynamicString,
  evaluateFunction,
  resolveAndAuthorizeFunction,
  lookupCatalogHandler,
  toBool,
  openUrl,
  createRendererCapabilities
} = require('./data-model');
const { FORBIDDEN_KEYS, parsePointer, toPointer, getIn, setIn, resolveSegs, toPropertyPath, computeTreePatches, encodeUiKey } = require('./pointer');
const { hasMarkdown, parseMarkdown } = require('./markdown');

const MAX_DEPTH = 32;
const MAX_TOTAL_NODES = 5000;

/**
 * Standard Basic Catalog Icon glyph map (59 standard icons + legacy aliases)
 */
const ICON_MAP = {
  accountCircle: '👤',
  add: '➕',
  arrowBack: '←',
  arrowForward: '→',
  attachFile: '📎',
  calendarToday: '📅',
  call: '📞',
  camera: '📷',
  check: '✅',
  close: '✕',
  delete: '🗑',
  download: '⬇',
  edit: '✏️',
  event: '🗓',
  error: '❌',
  fastForward: '⏩',
  favorite: '❤️',
  favoriteOff: '🤍',
  folder: '📁',
  help: '❓',
  home: '🏠',
  info: 'ℹ️',
  locationOn: '📍',
  lock: '🔒',
  lockOpen: '🔓',
  mail: '✉️',
  menu: '☰',
  moreVert: '⋮',
  moreHoriz: '⋯',
  notificationsOff: '🔕',
  notifications: '🔔',
  pause: '⏸',
  payment: '💳',
  person: '👤',
  phone: '📞',
  photo: '🖼',
  play: '▶',
  print: '🖨',
  refresh: '🔄',
  rewind: '⏪',
  search: '🔍',
  send: '✈️',
  settings: '⚙️',
  share: '↗️',
  shoppingCart: '🛒',
  skipNext: '⏭',
  skipPrevious: '⏮',
  star: '⭐',
  starHalf: '✨',
  starOff: '☆',
  stop: '⏹',
  upload: '⬆',
  visibility: '👁',
  visibilityOff: '🙈',
  volumeDown: '🔉',
  volumeMute: '🔈',
  volumeOff: '🔇',
  volumeUp: '🔊',
  warning: '⚠️',
  // Legacy aliases preserved for backward compatibility
  flight: '✈️',
  calendar: '📅',
  time: '🕒',
  location: '📍',
  email: '✉️',
  music: '🎵',
  heart: '❤️',
};

const ICON_MAP_LOWER = Object.create(null);
for (const [k, v] of Object.entries(ICON_MAP)) {
  ICON_MAP_LOWER[k.toLowerCase()] = v;
}

const DYNAMIC_STRING_PROPS = new Set([
  'text',
  'url',
  'label',
  'title',
  'subtitle',
  'artist',
  'poster',
  'posterUrl',
  'address',
  'description',
  'placeholder',
  'header',
]);

const RESOLVABLE_PROPS = [
  'text',
  'url',
  'label',
  'name',
  'title',
  'subtitle',
  'artist',
  'poster',
  'posterUrl',
  'address',
  'description',
  'placeholder',
  'header',
  'direction',
];
const OWN_WIDTH_COMPONENTS = new Set(['Icon', 'Button', 'CheckBox']);
const OWN_WIDTH_IMAGE_VARIANTS = new Set(['icon', 'avatar']);
const FALLBACK_VALUE_PATH_PROPS = ['selectedValues', 'inputText', 'open'];
const DISTRIBUTED_JUSTIFY_SET = new Set(['spaceBetween', 'center', 'end', 'spaceAround', 'spaceEvenly']);
const ENGINE_RESERVED_PROPS = new Set([
  'id', 'component', 'variant', 'align', 'justify', 'fit', 'weight',
  'children', 'child', 'tabs', 'trigger', 'content', 'action', 'checks', '@checks',
  'disabled',
]);

function extractBoundPointer(rawPropVal, scope) {
  if (!isPathBinding(rawPropVal)) return null;
  const rawPath = rawPropVal['@path'] !== undefined ? rawPropVal['@path'] : rawPropVal.path;
  if (typeof rawPath !== 'string') return null;
  if (rawPath === '' && !(scope && Array.isArray(scope.base) && scope.base.length > 0)) {
    return null;
  }
  const segs = resolveSegs(rawPath, scope);
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (s === '__proto__' || s === 'prototype' || s === 'constructor') {
      return null;
    }
  }
  return toPointer(segs);
}

function parseFiniteNum(raw, fallback, dataModel, scope, evalCtx) {
  const val = resolveValue(raw, dataModel, scope, evalCtx);
  if (val === '' || val === null || val === undefined || typeof val === 'boolean') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function resolveActionItemList(rawList, dataModel, scope, evalCtx) {
  return rawList.map((entry) => {
    if (!entry || typeof entry !== 'object') {
      return resolveValue(entry, dataModel, scope, evalCtx);
    }
    const copy = {};
    for (const k of Object.keys(entry)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      copy[k] = k === 'action'
        ? entry.action
        : resolveDeep(entry[k], dataModel, scope, 0, undefined, evalCtx);
    }
    return copy;
  });
}

/**
 * Parses date/time string (ISO, space-separated datetime, HH:mm, or YYYY-MM-DD) into local picker parts
 */
function parseDateTimeParts(rawStr) {
  if (!rawStr) {
    return { date: '', time: '', timeSec: '00', isIso: false };
  }
  const str = String(rawStr);
  const parsedDate = new Date(str);
  const isIsoFormat = !isNaN(parsedDate.getTime()) && (str.includes('T') || str.includes('Z'));
  if (isIsoFormat) {
    const Y = parsedDate.getFullYear();
    const M = String(parsedDate.getMonth() + 1).padStart(2, '0');
    const D = String(parsedDate.getDate()).padStart(2, '0');
    const hh = String(parsedDate.getHours()).padStart(2, '0');
    const mm = String(parsedDate.getMinutes()).padStart(2, '0');
    const ss = String(parsedDate.getSeconds()).padStart(2, '0');
    return {
      date: `${Y}-${M}-${D}`,
      time: `${hh}:${mm}`,
      timeSec: ss,
      isIso: true,
    };
  }
  const spaceDtMatch = str.match(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})(?::(\d{2}))?/);
  if (spaceDtMatch) {
    return {
      date: spaceDtMatch[1],
      time: spaceDtMatch[2],
      timeSec: spaceDtMatch[3] || '00',
      isIso: false,
    };
  }
  if (str.includes(':') && !str.includes('T')) {
    return {
      date: '',
      time: str.slice(0, 5),
      timeSec: '00',
      isIso: false,
    };
  }
  return {
    date: str,
    time: '',
    timeSec: '00',
    isIso: false,
  };
}

/**
 * Collects executable function call references using the same traversal and predicate semantics as resolveDeep().
 */
function collectCalledFunctionSpecs(val, inheritedCatalogId = undefined, out = [], seen = new WeakSet(), depth = 0) {
  if (val == null) return out;
  if (typeof val === 'string') {
    const strFns = extractTemplateFunctionNames(val, new Set());
    for (const fn of strFns) {
      out.push({ fnName: fn, catalogId: inheritedCatalogId, isExplicitCatalog: false });
    }
    return out;
  }
  if (typeof val !== 'object' || depth > MAX_DEPTH || seen.has(val)) return out;
  seen.add(val);

  if (isPathBinding(val, true)) {
    return out;
  }

  if (isFunctionCall(val)) {
    const rawName = typeof val['@call'] === 'string' ? val['@call'] : val.call;
    const fnName = rawName.startsWith('@') ? rawName.slice(1) : rawName;
    const hasOwnCat = val['@catalogId'] !== undefined || val.catalogId !== undefined;
    const catId = val['@catalogId'] !== undefined ? val['@catalogId'] : val.catalogId;
    const effectiveCat = hasOwnCat ? catId : inheritedCatalogId;
    out.push({ fnName, catalogId: effectiveCat, isExplicitCatalog: hasOwnCat });
    if (val.args && typeof val.args === 'object') {
      collectCalledFunctionSpecs(val.args, effectiveCat, out, seen, depth + 1);
    }
    return out;
  }

  if (Array.isArray(val)) {
    for (const item of val) {
      collectCalledFunctionSpecs(item, inheritedCatalogId, out, seen, depth + 1);
    }
  } else {
    for (const k of Object.keys(val)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      collectCalledFunctionSpecs(val[k], inheritedCatalogId, out, seen, depth + 1);
    }
  }
  return out;
}

/**
 * Standard structured A2UI Error class with error code
 */
class A2UIError extends Error {
  constructor(code, message, details = {}) {
    super(typeof message === 'string' ? message : (details.message || code));
    this.name = 'A2UIError';
    this.code = code;
    this.details = details;
    if (typeof message === 'object' && message !== null) {
      Object.assign(this.details, message);
    }
  }
}

/**
 * A2UI standard structured error codes (renderer_to_agent.json#/$defs/error)
 */
const ErrorCodes = {
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNKNOWN_COMPONENT: 'UNKNOWN_COMPONENT',
  EXECUTION_ERROR: 'EXECUTION_ERROR',
  UNALLOWED_PARENT: 'UNALLOWED_PARENT',
  UNALLOWED_CHILD: 'UNALLOWED_CHILD',
  UNKNOWN_FUNCTION: 'UNKNOWN_FUNCTION',
  INVALID_FUNCTION_CALL: 'INVALID_FUNCTION_CALL',
  UNKNOWN_ERROR: 'UNKNOWN_ERROR',
  NO_TRANSPORT: 'NO_TRANSPORT',
  CANCELLED: 'CANCELLED',
  SURFACE_DELETED: 'SURFACE_DELETED',
  DISPOSED: 'DISPOSED',
  TIMEOUT: 'TIMEOUT',
};

/**
 * Fixed legacy key mapping table for copy-on-write normalization
 */
const LEGACY_KEY_MAPPINGS = [
  ['checks', '@checks'],
  ['catalogId', '@catalogId'],
  ['accessibility', '@accessibility'],
  ['metadata', '@metadata'],
];

/**
 * Normalizes component properties adhering to A2UI 1.0 standard with Copy-on-Write (zero allocation for pure 1.0)
 */
function normalizeComponent(comp, reportedConflicts = null, _surfaceId = 'unknown') {
  if (!comp || typeof comp !== 'object') return comp;

  let needsCopy = false;
  for (let i = 0; i < LEGACY_KEY_MAPPINGS.length; i++) {
    const legacyKey = LEGACY_KEY_MAPPINGS[i][0];
    if (comp[legacyKey] !== undefined) {
      needsCopy = true;
      break;
    }
  }

  if (!needsCopy) {
    if (Object.prototype.hasOwnProperty.call(comp, '__proto__') ||
        Object.prototype.hasOwnProperty.call(comp, 'constructor') ||
        Object.prototype.hasOwnProperty.call(comp, 'prototype')) {
      needsCopy = true;
    }
  }

  // Pure 1.0 (clean object with no legacy keys): zero allocation, return original reference directly
  if (!needsCopy) {
    return comp;
  }

  // Copy-on-write shallow copy with prototype pollution guard
  const normalized = {};
  for (const key of Object.keys(comp)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue;
    }
    normalized[key] = comp[key];
  }

  for (let i = 0; i < LEGACY_KEY_MAPPINGS.length; i++) {
    const [legacyKey, standardKey] = LEGACY_KEY_MAPPINGS[i];
    if (comp[legacyKey] !== undefined) {
      if (comp[standardKey] !== undefined) {
        // Value conflict: standard @ takes precedence, log warning once per id:key
        const warnKey = `${comp.id || 'anonymous'}:${legacyKey}`;
        if (reportedConflicts && !reportedConflicts.has(warnKey)) {
          reportedConflicts.add(warnKey);
          console.warn(`[A2UI 1.0] Conflict: Component '${comp.id}' has both '${standardKey}' and '${legacyKey}'. Standard '${standardKey}' takes precedence.`);
        }
      } else {
        // Only legacy key: migrate to standard @ key
        normalized[standardKey] = comp[legacyKey];
      }
      // Physically remove legacy key so downstream only reads 1.0 @ key
      delete normalized[legacyKey];
    }
  }

  return normalized;
}

/**
 * Basic Catalog known component collection
 */
const KNOWN_COMPONENTS = new Set([
  'Text',
  'Column',
  'Row',
  'Card',
  'Button',
  'Divider',
  'Image',
  'TextField',
  'List',
  'CheckBox',
  'DateTimeInput',
  'ChoicePicker',
  'Modal',
  'Slider',
  'Tabs',
  'AudioPlayer',
  'Video',
  'Icon',
  'View',
  'Surface',
]);

class A2UIEngine {
  constructor(options = {}) {
    this.surfaces = new Map();
    this.listeners = new Set();
    this.invalidationListeners = new Set();
    this.outboundListeners = new Set();
    this.errorListeners = new Set();
    this.rendererFunctions = new Map();
    this.customFunctions = new Map();
    this.customComponents = new Set();
    this.catalogs = new Map();
    this._storage = new Map();
    this._clipboard = '';
    this._lastVibrate = null;
    this.pendingAgentCalls = new Map();
    this.inFlightFunctionCalls = new Set();
    this.executedFunctionCalls = new Set();
    this._callSeq = 0;
    this._isDestroyed = false;
    this._rendererCallEpoch = 0;
    this.legacyOutbound = options.legacyOutbound !== undefined ? Boolean(options.legacyOutbound) : true;
    this.strictCatalog = Boolean(options.strictCatalog);
    this.warnDeprecatedTheme = Boolean(options.warnDeprecatedTheme);
    this.registerBuiltinRendererFunctions();
    this.registerBuiltinFunctions();
  }

  /**
   * Register built-in local state action functions (executed only under user activation)
   */
  registerBuiltinFunctions() {
    const resolveTargetSegs = (args, ctx) => {
      const rawPath = args.path !== undefined ? args.path : args.target;
      if (typeof rawPath !== 'string' || rawPath === '') return null;
      return resolveSegs(rawPath, ctx && ctx.scope ? ctx.scope : null);
    };

    this.registerFunction('setValue', (args = {}, ctx = {}) => {
      if (!ctx || !ctx.allowUserActivation || !ctx.engine || !ctx.surfaceId) return undefined;
      const segs = resolveTargetSegs(args, ctx);
      if (!segs || segs.length === 0) return undefined;
      const absPath = toPointer(segs);
      const nextVal = args.value !== undefined ? args.value : null;
      ctx.engine.updateLocalValue(ctx.surfaceId, absPath, nextVal);
      ctx.engine.notify(ctx.surfaceId);
      return nextVal;
    });

    this.registerFunction('toggleValue', (args = {}, ctx = {}) => {
      if (!ctx || !ctx.allowUserActivation || !ctx.engine || !ctx.surfaceId) return undefined;
      const surface = ctx.engine.surfaces.get(ctx.surfaceId);
      if (!surface) return undefined;
      const segs = resolveTargetSegs(args, ctx);
      if (!segs || segs.length === 0) return undefined;
      const current = getIn(surface.dataModel, segs);
      const nextVal = !toBool(current);
      ctx.engine.updateLocalValue(ctx.surfaceId, toPointer(segs), nextVal);
      ctx.engine.notify(ctx.surfaceId);
      return nextVal;
    });

    this.registerFunction('adjustValue', (args = {}, ctx = {}) => {
      if (!ctx || !ctx.allowUserActivation || !ctx.engine || !ctx.surfaceId) return undefined;
      const surface = ctx.engine.surfaces.get(ctx.surfaceId);
      if (!surface) return undefined;
      const segs = resolveTargetSegs(args, ctx);
      if (!segs || segs.length === 0) return undefined;
      const current = Number(getIn(surface.dataModel, segs)) || 0;
      const rawDelta = args.delta !== undefined
        ? args.delta
        : (args.step !== undefined ? args.step : (args.amount !== undefined ? args.amount : (args.value !== undefined ? args.value : 1)));
      const delta = Number(rawDelta);
      let nextVal = current + (Number.isFinite(delta) ? delta : 0);
      if (args.min !== undefined && Number.isFinite(Number(args.min))) {
        nextVal = Math.max(Number(args.min), nextVal);
      }
      if (args.max !== undefined && Number.isFinite(Number(args.max))) {
        nextVal = Math.min(Number(args.max), nextVal);
      }
      ctx.engine.updateLocalValue(ctx.surfaceId, toPointer(segs), nextVal);
      ctx.engine.notify(ctx.surfaceId);
      return nextVal;
    });
  }

  /**
   * Register extension expression/action function (e.g. Foundation Catalog functions)
   */
  registerFunction(name, handler) {
    if (typeof name === 'string' && name && typeof handler === 'function') {
      this.customFunctions.set(name, handler);
    }
  }

  /**
   * Add or register catalog metadata and optional function handlers.
   * By default (when strictCatalog is false), registration stores metadata only and does not enforce authorization.
   * components, functions and allowedCallers are descriptive, not access-control lists.
   * Callers must authorize untrusted requests before dispatching them to the engine.
   */
  addCatalog(catalogId, def = {}) {
    if (!catalogId || typeof catalogId !== 'string') return null;
    if (this.strictCatalog && this.catalogs.has(catalogId)) {
      throw new A2UIError(ErrorCodes.VALIDATION_FAILED, `CatalogError: Catalog already registered: ${catalogId}`);
    }
    const normalizedDef = def && typeof def === 'object' ? def : {};

    const functionNames = [];
    const functionMeta = new Map();
    const functionHandlers = new Map();
    if (Array.isArray(normalizedDef.functions) || normalizedDef.functions instanceof Set) {
      for (const fn of normalizedDef.functions) {
        if (typeof fn === 'string') {
          functionNames.push(fn);
        } else if (fn && typeof fn === 'object' && typeof fn.name === 'string') {
          functionNames.push(fn.name);
          functionMeta.set(fn.name, {
            allowedCallers: Array.isArray(fn.allowedCallers) ? fn.allowedCallers.slice() : undefined,
            requiresUserActivation: Boolean(fn.requiresUserActivation),
          });
        }
      }
    } else if (normalizedDef.functions && typeof normalizedDef.functions === 'object') {
      for (const [fnName, fnSpec] of Object.entries(normalizedDef.functions)) {
        functionNames.push(fnName);
        if (fnSpec && typeof fnSpec === 'object') {
          functionMeta.set(fnName, {
            allowedCallers: Array.isArray(fnSpec.allowedCallers) ? fnSpec.allowedCallers.slice() : undefined,
            requiresUserActivation: Boolean(fnSpec.requiresUserActivation),
          });
        }
      }
    }

    if (normalizedDef.functionHandlers && typeof normalizedDef.functionHandlers === 'object') {
      const entries = normalizedDef.functionHandlers instanceof Map
        ? normalizedDef.functionHandlers.entries()
        : Object.entries(normalizedDef.functionHandlers);
      for (const [fnName, handler] of entries) {
        if (typeof handler === 'function') {
          functionHandlers.set(fnName, handler);
          if (!functionNames.includes(fnName)) {
            functionNames.push(fnName);
          }
        }
      }
    }

    const catalogRecord = {
      catalogId,
      components: new Set(normalizedDef.components || []),
      functions: new Set(functionNames),
      functionMeta,
      functionHandlers,
      allowedCallers: normalizedDef.allowedCallers || ['agent', 'renderer'],
      compatibleCatalogIds: Array.isArray(normalizedDef.compatibleCatalogIds)
        ? normalizedDef.compatibleCatalogIds.slice()
        : [],
      ...(normalizedDef.protocolVersion !== undefined ? { protocolVersion: normalizedDef.protocolVersion } : {}),
      ...(normalizedDef.requiresUserActivation !== undefined ? { requiresUserActivation: Boolean(normalizedDef.requiresUserActivation) } : {}),
      propagateToAllSurfaces: Boolean(normalizedDef.propagateToAllSurfaces),
      strict: Boolean(normalizedDef.strict),
    };

    this.catalogs.set(catalogId, catalogRecord);

    // Propagate newly added catalog to compatible active surfaces
    for (const surface of this.surfaces.values()) {
      if (!surface.catalogIds) {
        surface.catalogIds = new Set();
        if (surface.catalogId) surface.catalogIds.add(surface.catalogId);
      }
      const isCompatible =
        surface.catalogId === catalogId ||
        surface.catalogIds.has(catalogId) ||
        (normalizedDef.protocolVersion !== undefined &&
          surface.protocolVersion !== undefined &&
          surface.protocolVersion === normalizedDef.protocolVersion) ||
        (Array.isArray(normalizedDef.compatibleCatalogIds) &&
          normalizedDef.compatibleCatalogIds.some((id) => surface.catalogId === id || surface.catalogIds.has(id))) ||
        normalizedDef.propagateToAllSurfaces === true;
      if (isCompatible) {
        surface.catalogIds.add(catalogId);
      }
    }

    return catalogRecord;
  }

  /**
   * Register catalog metadata only; this does not enforce authorization.
   * components, functions and allowedCallers are descriptive, not access-control lists.
   * Callers must authorize untrusted requests before dispatching them to the engine.
   */
  registerCatalog(catalogId, def = {}) {
    return this.addCatalog(catalogId, def);
  }

  /**
   * Builds a unified evaluation context for expression/function evaluation on a surface
   */
  _buildEvalCtx(surface, overrides = {}) {
    const surfaceId = overrides.surfaceId !== undefined
      ? overrides.surfaceId
      : (surface ? surface.surfaceId : null);
    const catalogId = overrides.catalogId !== undefined
      ? overrides.catalogId
      : (surface ? surface.catalogId : null);
    return {
      customFunctions: this.customFunctions,
      catalogs: this.catalogs,
      surfaceCatalogIds: surface && surface.catalogIds ? surface.catalogIds : null,
      explicitSurfaceCatalogIds: surface && surface.explicitCatalogIds ? surface.explicitCatalogIds : null,
      catalogId,
      surfaceProtocolVersion: surface ? surface.protocolVersion : undefined,
      strictCatalog: Boolean(this.strictCatalog),
      rendererFunctions: this.rendererFunctions,
      engine: this,
      surfaceId,
      scope: overrides.scope || null,
      caller: overrides.caller || 'renderer',
      allowUserActivation: Boolean(overrides.allowUserActivation),
      ...(overrides.explicitCallCatalogId !== undefined ? { explicitCallCatalogId: Boolean(overrides.explicitCallCatalogId) } : {}),
      ...(overrides.onBoundaryError ? { onBoundaryError: overrides.onBoundaryError } : {}),
      ...(overrides.visitingChecks ? { visitingChecks: overrides.visitingChecks } : {}),
      ...(overrides.checkState ? { checkState: overrides.checkState } : {}),
    };
  }

  /**
   * Evaluates @checks on a component using the engine's full evaluation context
   */
  _evaluateComponentChecks(surface, comp, scope = null, evalCtx = null) {
    if (!surface || !comp) {
      return { valid: true, failedCheck: null, validationError: undefined, resolvedChecks: [] };
    }
    const rawChecks = comp['@checks'] !== undefined ? comp['@checks'] : comp.checks;
    if (!Array.isArray(rawChecks) || rawChecks.length === 0) {
      return { valid: true, failedCheck: null, validationError: undefined, resolvedChecks: [] };
    }
    const checkState = (evalCtx && evalCtx.checkState && typeof evalCtx.checkState === 'object')
      ? evalCtx.checkState
      : {
          visiting: (evalCtx && evalCtx.visitingChecks instanceof Set) ? evalCtx.visitingChecks : new Set(),
          cache: new Map(),
          depth: 0,
        };
    const visitKey = JSON.stringify([
      comp.id,
      scope && Array.isArray(scope.base) ? scope.base.map(String) : null,
    ]);
    if (checkState.cache.has(visitKey)) {
      return checkState.cache.get(visitKey);
    }
    if (checkState.visiting.has(visitKey)) {
      checkState.sawCycle = true;
      return {
        valid: false,
        failedCheck: null,
        validationError: 'Cyclic validation check',
        resolvedChecks: [],
      };
    }
    if (checkState.depth >= MAX_DEPTH) {
      return {
        valid: false,
        failedCheck: null,
        validationError: 'Validation check depth limit exceeded',
        resolvedChecks: [],
      };
    }

    const compCatalogId = comp['@catalogId'] !== undefined ? comp['@catalogId'] : comp.catalogId;
    const baseCtx = evalCtx || this._buildEvalCtx(surface, {
      catalogId: compCatalogId || surface.catalogId,
      scope,
      caller: 'renderer',
      allowUserActivation: false,
      checkState,
    });
    const ctx = baseCtx.checkState === checkState
      ? baseCtx
      : Object.assign({}, baseCtx, { checkState, visitingChecks: checkState.visiting });

    checkState.visiting.add(visitKey);
    checkState.depth += 1;
    const prevSawCycle = Boolean(checkState.sawCycle);
    checkState.sawCycle = false;
    let resolvedChecks;
    try {
      resolvedChecks = resolveDeep(rawChecks, surface.dataModel, scope, 0, new WeakSet(), ctx);
    } finally {
      checkState.visiting.delete(visitKey);
      checkState.depth -= 1;
    }
    const subtreeSawCycle = Boolean(checkState.sawCycle);
    checkState.sawCycle = prevSawCycle || subtreeSawCycle;

    const failedCheck = resolvedChecks.find((c) => !toBool(c && c.condition));
    let res;
    if (!failedCheck) {
      res = { valid: true, failedCheck: null, validationError: undefined, resolvedChecks };
    } else {
      const condMsg = (failedCheck.condition && typeof failedCheck.condition === 'object' && failedCheck.condition.message)
        ? failedCheck.condition.message
        : '';
      const validationError = (failedCheck.message !== undefined && failedCheck.message !== null && failedCheck.message !== '')
        ? failedCheck.message
        : (condMsg || 'Validation failed');
      res = { valid: false, failedCheck, validationError, resolvedChecks };
    }
    if (!subtreeSawCycle) {
      checkState.cache.set(visitKey, res);
    }
    return res;
  }

  /**
   * Checks whether the given component IDs on a surface pass all @checks
   */
  areComponentsValid(surfaceId, componentIds, scope = null, checkStateOrVisiting = null) {
    const surface = this.surfaces.get(surfaceId);
    if (!surface || !Array.isArray(componentIds)) return false;
    const checkState = (checkStateOrVisiting && !(checkStateOrVisiting instanceof Set) && typeof checkStateOrVisiting === 'object')
      ? checkStateOrVisiting
      : {
          visiting: checkStateOrVisiting instanceof Set ? checkStateOrVisiting : new Set(),
          cache: new Map(),
          depth: 0,
        };
    for (const id of componentIds) {
      const comp = surface.components.get(id);
      if (!comp) continue;
      const compCatalogId = comp['@catalogId'] !== undefined ? comp['@catalogId'] : comp.catalogId;
      const evalCtx = this._buildEvalCtx(surface, {
        catalogId: compCatalogId || surface.catalogId,
        scope,
        caller: 'renderer',
        allowUserActivation: false,
        checkState,
      });
      const res = this._evaluateComponentChecks(surface, comp, scope, evalCtx);
      if (!res.valid) return false;
    }
    return true;
  }

  /**
   * Validates and ingests component definitions atomically per component
   */
  _ingestComponents(surface, components) {
    if (!Array.isArray(components)) return;
    const surfaceId = surface.surfaceId;
    if (!surface.reportedUnknown) surface.reportedUnknown = new Set();
    if (!surface.reportedConflicts) surface.reportedConflicts = new Set();

    components.forEach((rawComp, idx) => {
      if (!rawComp || typeof rawComp !== 'object') {
        this.emitError(surfaceId, ErrorCodes.VALIDATION_FAILED, `/components/${idx}`, 'Component must be an object');
        return;
      }
      if (!rawComp.id) {
        this.emitError(surfaceId, ErrorCodes.VALIDATION_FAILED, `/components/${idx}`, 'Component missing id');
        return;
      }
      const comp = normalizeComponent(rawComp, surface.reportedConflicts, surfaceId);
      const compName = comp.component;
      const compCatalogId = comp['@catalogId'] !== undefined ? comp['@catalogId'] : comp.catalogId;
      let rejectedByStrict = false;
      if (this.strictCatalog && compCatalogId) {
        const cat = this._resolveCatalogRecord(compCatalogId);
        if (!cat || (surface.protocolVersion && cat.protocolVersion && surface.protocolVersion !== cat.protocolVersion)) {
          this.emitError(surfaceId, ErrorCodes.VALIDATION_FAILED, `/components/${comp.id}/@catalogId`, `CatalogError: Incompatible or unknown catalog '${compCatalogId}'`);
          rejectedByStrict = true;
        }
      }
      if (!rejectedByStrict && !this._isKnownComponentForSurface(surface, compName, compCatalogId)) {
        const errKey = `${comp.id}:${compName}`;
        if (!surface.reportedUnknown.has(errKey)) {
          surface.reportedUnknown.add(errKey);
          this.emitError(surfaceId, ErrorCodes.UNKNOWN_COMPONENT, `/components/${comp.id}/component`, `Unknown component: ${compName}`);
        }
        if (this.strictCatalog) {
          rejectedByStrict = true;
        }
      }
      if (rejectedByStrict) {
        return;
      }
      surface.components.set(comp.id, comp);
      if (comp.id === 'root') {
        surface.rootId = 'root';
      }
    });
  }

  _resolveCatalogRecord(catalogId) {
    if (!catalogId) return null;
    if (this.catalogs.has(catalogId)) return this.catalogs.get(catalogId);
    if (catalogId === DEFAULT_CATALOG_ID) {
      return {
        ...BUILTIN_BASIC_CATALOG,
        components: KNOWN_COMPONENTS,
      };
    }
    return null;
  }

  /**
   * Checks whether a component name is known either in built-in Basic Catalog, custom components, or surface catalogs.
   */
  _isKnownComponentForSurface(surface, compName, explicitCatalogId) {
    if (!compName) return true;
    if (KNOWN_COMPONENTS.has(compName) || this.customComponents.has(compName)) {
      return true;
    }
    if (explicitCatalogId && this.catalogs.has(explicitCatalogId)) {
      const cat = this.catalogs.get(explicitCatalogId);
      if (cat && cat.components && cat.components.has(compName)) {
        if (!surface || !surface.protocolVersion || !cat.protocolVersion || surface.protocolVersion === cat.protocolVersion) {
          return true;
        }
      }
    }
    if (surface && surface.catalogIds) {
      for (const cid of surface.catalogIds) {
        const cat = this.catalogs.get(cid);
        if (cat && cat.components && cat.components.has(compName)) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Validates caller-boundary constraints via shared resolveAndAuthorizeFunction
   */
  _checkCallerBoundary(fnItems, defaultCatalogId, surface, caller, allowUserActivation, explicitCallCatalog = false) {
    for (const item of fnItems) {
      const fnName = (item && typeof item === 'object') ? item.fnName : item;
      if (!fnName) continue;
      const isObj = Boolean(item && typeof item === 'object');
      const itemHasExplicit = isObj && item.isExplicitCatalog !== undefined
        ? Boolean(item.isExplicitCatalog)
        : Boolean(isObj && item.catalogId !== undefined);
      const effectiveCat = (isObj && item.catalogId !== undefined)
        ? item.catalogId
        : (defaultCatalogId !== undefined ? defaultCatalogId : (surface ? surface.catalogId : null));
      const checkCtx = this._buildEvalCtx(surface, {
        catalogId: effectiveCat,
        caller,
        allowUserActivation,
        explicitCallCatalogId: itemHasExplicit || explicitCallCatalog,
      });
      const auth = resolveAndAuthorizeFunction(fnName, checkCtx);
      if (!auth.allowed) {
        return auth.reason;
      }
    }
    return null;
  }

  /**
   * Register built-in client privileged functions (supports MiniProgram and Node test environment)
   */
  registerBuiltinRendererFunctions() {
    // 1. getSystemInfo: returns system metrics such as model, OS, screen dimensions
    this.registerRendererFunction('getSystemInfo', () => {
      if (typeof wx !== 'undefined' && (wx.getSystemInfoSync || wx.getDeviceInfo)) {
        if (wx.getSystemInfoSync) {
          return wx.getSystemInfoSync();
        }
        return Object.assign(
          {},
          wx.getDeviceInfo ? wx.getDeviceInfo() : {},
          wx.getWindowInfo ? wx.getWindowInfo() : {},
          wx.getAppBaseInfo ? wx.getAppBaseInfo() : {}
        );
      }
      return {
        brand: 'devtools',
        model: 'iPhone 14 Pro',
        pixelRatio: 3,
        screenWidth: 393,
        screenHeight: 852,
        windowWidth: 393,
        windowHeight: 852,
        statusBarHeight: 54,
        language: 'zh_CN',
        version: '8.0.40',
        system: 'iOS 16.5',
        platform: 'devtools',
        SDKVersion: '3.0.0',
      };
    });

    // 2. setClipboard: write content to clipboard
    this.registerRendererFunction('setClipboard', (args = {}) => {
      const text = args.data !== undefined ? args.data : (args.text !== undefined ? args.text : String(args.value || ''));
      if (typeof wx !== 'undefined' && wx.setClipboardData) {
        wx.setClipboardData({ data: String(text) });
      }
      this._clipboard = String(text);
      return { success: true, data: String(text), text: String(text) };
    });

    this.registerRendererFunction('getClipboard', () => {
      return { success: true, data: this._clipboard || '', text: this._clipboard || '' };
    });

    // 3. vibrate / hapticFeedback: trigger vibration feedback
    const vibrateHandler = (args = {}) => {
      const type = args.type || args.style || 'short';
      if (typeof wx !== 'undefined') {
        if (type === 'long' && wx.vibrateLong) {
          wx.vibrateLong();
        } else if (wx.vibrateShort) {
          const wxType = type === 'heavy' ? 'heavy' : (type === 'medium' ? 'medium' : 'light');
          wx.vibrateShort({ type: wxType });
        }
      }
      this._lastVibrate = { type, timestamp: Date.now() };
      return { success: true, type };
    };
    this.registerRendererFunction('vibrate', vibrateHandler);
    this.registerRendererFunction('hapticFeedback', vibrateHandler);

    // 4. getStorage / setStorage: read/write local storage
    this.registerRendererFunction('setStorage', (args = {}) => {
      const key = String(args.key || '');
      const val = args.data !== undefined ? args.data : (args.value !== undefined ? args.value : null);
      if (typeof wx !== 'undefined' && wx.setStorageSync) {
        wx.setStorageSync(key, val);
      }
      this._storage.set(key, val);
      return { success: true, key, value: val, data: val };
    });

    this.registerRendererFunction('getStorage', (args = {}) => {
      const key = String(args.key || '');
      let val;
      if (typeof wx !== 'undefined' && wx.getStorageSync) {
        val = wx.getStorageSync(key);
      } else {
        val = this._storage.get(key);
      }
      const exists = val !== undefined && val !== null;
      return {
        success: exists,
        key,
        value: exists ? val : null,
        data: exists ? val : null,
      };
    });

    // 5. openUrl
    this.registerRendererFunction('openUrl', (args = {}) => {
      const url = args.url || args.target;
      const res = openUrl(url);
      if (!res.success) {
        throw new Error(res.error || 'Failed to open URL');
      }
      return res;
    });
  }

  /**
   * Register custom client function
   */
  registerRendererFunction(name, handler) {
    this.rendererFunctions.set(name, handler);
  }

  /**
   * Register allowed custom component type
   */
  registerComponent(name) {
    this.customComponents.add(name);
  }

  registerCustomComponent(name) {
    this.registerComponent(name);
  }

  /**
   * Register outbound message listener (Action, rendererFunctionResponse, error, etc.)
   */
  onOutboundMessage(listener) {
    this.outboundListeners.add(listener);
    return () => this.outboundListeners.delete(listener);
  }

  setOutboundListener(listener) {
    this.outboundListener = listener;
  }

  subscribeOutbound(listener) {
    return this.onOutboundMessage(listener);
  }

  addOutboundListener(listener) {
    return this.onOutboundMessage(listener);
  }

  dispatchOutbound(msg) {
    let delivered = 0;
    const errors = [];
    let primaryDelivered = false;
    let primaryError = null;

    if (this.outboundListener) {
      try {
        this.outboundListener(msg);
        delivered++;
        primaryDelivered = true;
      } catch (e) {
        errors.push(e);
        primaryError = e;
        console.error('[A2UI] outboundListener error:', e);
      }
    }
    for (const listener of this.outboundListeners) {
      try {
        listener(msg);
        delivered++;
      } catch (e) {
        errors.push(e);
        console.error('[A2UI] outbound listener error:', e);
      }
    }
    return { delivered, errors, primaryDelivered, primaryError };
  }

  /**
   * Unified outbound message wrapper supporting A2UI 1.0 renderer_to_agent and legacyOutbound mode
   */
  wrapOutbound(kind, body) {
    if (this.legacyOutbound) {
      if (kind === 'action') {
        const actionWithEvent = Object.assign({}, body, { event: body });
        return {
          version: 'v1.0',
          action: actionWithEvent,
          event: body,
          renderer_to_agent: {
            action: body,
          },
        };
      }
      return {
        version: 'v1.0',
        [kind]: body,
        renderer_to_agent: {
          [kind]: body,
        },
      };
    }

    // Pure 1.0 standard output
    return {
      version: A2UI_VERSION,
      [kind]: body,
      renderer_to_agent: {
        [kind]: body,
      },
    };
  }

  /**
   * Create standard structured error protocol message (renderer_to_agent.json#/$defs/error)
   */
  createErrorMessage(surfaceId, code, path, message, options = {}) {
    const resolvedCode = code || ErrorCodes.EXECUTION_ERROR;
    const opts = options && typeof options === 'object' ? options : {};
    const surfaceScopedCodes = new Set([
      ErrorCodes.VALIDATION_FAILED,
      ErrorCodes.UNALLOWED_PARENT,
      ErrorCodes.UNALLOWED_CHILD,
    ]);
    if (opts.functionCallId && !surfaceScopedCodes.has(resolvedCode)) {
      return this.wrapOutbound('error', {
        code: resolvedCode,
        message: message ? String(message) : '',
        functionCallId: String(opts.functionCallId),
      });
    }
    const errorObj = {
      code: resolvedCode,
      surfaceId: surfaceId || 'unknown',
      path: path !== undefined && path !== null ? String(path) : '/',
      message: message ? String(message) : '',
    };
    return this.wrapOutbound('error', errorObj);
  }

  emitError(surfaceId, code, path, message, options = {}) {
    const errorMsg = this.createErrorMessage(surfaceId, code, path, message, options);
    this.dispatchOutbound(errorMsg);
    for (const listener of this.errorListeners) {
      try {
        listener(errorMsg);
      } catch (e) {
        console.error('[A2UI] error listener error:', e);
      }
    }
    return errorMsg;
  }

  onError(listener) {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }

  addErrorListener(listener) {
    return this.onError(listener);
  }

  /**
   * Construct standard response message adhering to renderer_to_agent.json#/$defs/rendererFunctionResponse
   */
  createRendererFunctionResponse(functionCallId, result, error = null) {
    let respPayload;
    if (error) {
      let errObj;
      if (typeof error === 'string') {
        errObj = { code: ErrorCodes.EXECUTION_ERROR, message: error };
      } else if (error && typeof error === 'object') {
        errObj = {
          code: error.code || ErrorCodes.EXECUTION_ERROR,
          message: error.message || String(error),
          ...(error.details ? { details: error.details } : {})
        };
      } else {
        errObj = {
          code: ErrorCodes.EXECUTION_ERROR,
          message: String(error != null ? error : 'Execution error'),
        };
      }
      respPayload = {
        functionCallId,
        error: errObj,
      };
    } else {
      respPayload = {
        functionCallId,
        response: result,
        value: result,
      };
    }
    return this.wrapOutbound('rendererFunctionResponse', respPayload);
  }

  createRendererFunctionErrorResponse(functionCallId, error) {
    return this.createRendererFunctionResponse(functionCallId, null, error);
  }

  createCustomActionMessage(surfaceId, componentId, actionData = {}) {
    const rawAction = (actionData && typeof actionData === 'object') ? actionData : {};
    const action = Object.assign({}, rawAction, {
      surfaceId: surfaceId || rawAction.surfaceId || '',
      sourceComponentId: componentId || rawAction.sourceComponentId || 'custom_component',
      timestamp: rawAction.timestamp || new Date().toISOString(),
    });
    return this.wrapOutbound('action', action);
  }

  /**
   * Client-initiated Remote Procedure Call to Agent (Client -> Agent RPC)
   */
  callAgentFunction(surfaceId, callFunction, options = {}) {
    const opts = (options && typeof options === 'object') ? options : {};

    if (this._isDestroyed) {
      return Promise.reject(new A2UIError(ErrorCodes.DISPOSED, 'A2UIEngine has been destroyed'));
    }

    if (this.pendingAgentCalls.size >= 1000) {
      return Promise.reject(new A2UIError(ErrorCodes.EXECUTION_ERROR, 'Exceeded maximum pending RPC calls limit (1000)'));
    }

    if (!callFunction || typeof callFunction !== 'object') {
      return Promise.reject(new A2UIError(ErrorCodes.VALIDATION_FAILED, 'Invalid callFunction payload'));
    }

    const fnName = callFunction['@call'] || callFunction.call || callFunction.name;
    if (!fnName || typeof fnName !== 'string') {
      return Promise.reject(new A2UIError(ErrorCodes.VALIDATION_FAILED, 'Missing or invalid function name in callFunction'));
    }

    const hasTransport = Boolean(this.outboundListener) || this.outboundListeners.size > 0;
    if (!hasTransport) {
      return Promise.reject(new A2UIError(ErrorCodes.NO_TRANSPORT, 'No outbound transport listener registered to dispatch callAgentFunction'));
    }

    let timeout = 10000;
    if (opts.timeout !== undefined) {
      const parsedTimeout = Number(opts.timeout);
      if (Number.isFinite(parsedTimeout) && parsedTimeout >= 0) {
        timeout = Math.min(parsedTimeout, 2147483647);
      } else {
        return Promise.reject(new A2UIError(ErrorCodes.VALIDATION_FAILED, `Invalid timeout option: expected non-negative number, got ${opts.timeout}`));
      }
    }

    this._callSeq += 1;
    const functionCallId = `agcall_${Date.now()}_${this._callSeq}_${Math.random().toString(36).slice(2, 6)}`;
    const surface = surfaceId ? this.surfaces.get(surfaceId) : null;
    const dataModel = surface ? surface.dataModel : {};
    const rawArgs = callFunction.args || {};
    const catalogId = callFunction['@catalogId'] || callFunction.catalogId || (surface ? surface.catalogId : undefined);
    const evalCtx = this._buildEvalCtx(surface, {
      surfaceId: surfaceId || (surface ? surface.surfaceId : undefined),
      catalogId,
      caller: 'renderer',
      allowUserActivation: false,
    });
    const args = resolveDeep(rawArgs, dataModel, null, 0, new WeakSet(), evalCtx);

    const callPayload = {
      surfaceId: surfaceId || (surface ? surface.surfaceId : 'unknown'),
      functionCallId,
      callFunction: {
        '@call': fnName,
        ...(catalogId ? { catalogId } : {}),
        args,
      },
    };

    return new Promise((resolve, reject) => {
      let timer = null;
      if (timeout > 0) {
        timer = setTimeout(() => {
          if (this.pendingAgentCalls.has(functionCallId)) {
            this.pendingAgentCalls.delete(functionCallId);
            reject(new A2UIError(ErrorCodes.TIMEOUT, `callAgentFunction timed out after ${timeout}ms: ${functionCallId}`, { functionCallId, surfaceId }));
          }
        }, timeout);
      }

      this.pendingAgentCalls.set(functionCallId, {
        resolve,
        reject,
        timer,
        surfaceId,
        functionCallId,
      });

      const msg = this.wrapOutbound('callAgentFunction', callPayload);
      try {
        const { delivered, errors, primaryError } = this.dispatchOutbound(msg);
        if (primaryError || (delivered === 0 && errors.length > 0)) {
          if (timer) clearTimeout(timer);
          this.pendingAgentCalls.delete(functionCallId);
          const cause = primaryError || errors[0];
          reject(new A2UIError(ErrorCodes.EXECUTION_ERROR, `Failed to dispatch outbound message: ${cause?.message || cause}`, { errors }));
        }
      } catch (err) {
        if (timer) clearTimeout(timer);
        this.pendingAgentCalls.delete(functionCallId);
        reject(err);
      }
    });
  }

  /**
   * Handle Agent response to previously dispatched callAgentFunction
   */
  handleAgentFunctionResponse(respData) {
    if (!respData || typeof respData !== 'object') {
      return null;
    }
    const { functionCallId, surfaceId, value, response, error } = respData;
    if (!functionCallId) {
      console.warn('[A2UI] agentFunctionResponse received without functionCallId');
      return null;
    }

    const pending = this.pendingAgentCalls.get(functionCallId);
    if (!pending) {
      console.warn(`[A2UI] agentFunctionResponse ignored for unknown or expired functionCallId: '${functionCallId}'`);
      return null;
    }

    if (surfaceId && pending.surfaceId && surfaceId !== pending.surfaceId) {
      console.warn(`[A2UI] agentFunctionResponse surfaceId mismatch: expected '${pending.surfaceId}', got '${surfaceId}'`);
      return null;
    }

    if (pending.timer) {
      clearTimeout(pending.timer);
    }
    this.pendingAgentCalls.delete(functionCallId);

    const result = value !== undefined ? value : response;
    if (error) {
      const errObj = new A2UIError(
        error.code || ErrorCodes.EXECUTION_ERROR,
        error.message || String(error),
        { functionCallId, error }
      );
      pending.reject(errObj);
    } else {
      pending.resolve(result);
    }

    return {
      agentFunctionResponse: {
        functionCallId,
        ...(error ? { error } : { response: result, value: result }),
      },
    };
  }

  /**
   * Safe rejection of pending Agent RPC calls
   */
  _rejectPendingCalls(code, filterFn = null) {
    const entries = Array.from(this.pendingAgentCalls.values());
    for (const pending of entries) {
      if (!filterFn || filterFn(pending)) {
        if (pending.timer) {
          clearTimeout(pending.timer);
        }
        this.pendingAgentCalls.delete(pending.functionCallId);
        pending.reject(new A2UIError(code, `Agent RPC call ${code.toLowerCase()}: ${pending.functionCallId}`, {
          functionCallId: pending.functionCallId,
          surfaceId: pending.surfaceId,
        }));
      }
    }
  }

  /**
   * Execute client function call (Agent -> Client RPC)
   */
  executeRendererFunction(callData) {
    if (this._isDestroyed) return null;

    if (!callData || typeof callData !== 'object') {
      return this.emitError('unknown', ErrorCodes.VALIDATION_FAILED, '/', 'Invalid callRendererFunction payload');
    }

    const { surfaceId, functionCallId, callFunction } = callData;

    if (!functionCallId) {
      return this.emitError(surfaceId || 'unknown', ErrorCodes.VALIDATION_FAILED, '/functionCallId', 'Missing required functionCallId');
    }

    // Idempotency guard: prevent duplicate side effects while in-flight or already completed
    if (this.inFlightFunctionCalls.has(functionCallId) || this.executedFunctionCalls.has(functionCallId)) {
      return null;
    }
    this.inFlightFunctionCalls.add(functionCallId);

    const epoch = this._rendererCallEpoch;
    const isSameEpoch = () => !this._isDestroyed && this._rendererCallEpoch === epoch;
    const recordCompletedCall = () => {
      if (!isSameEpoch()) return false;
      this.inFlightFunctionCalls.delete(functionCallId);
      this.executedFunctionCalls.add(functionCallId);
      if (this.executedFunctionCalls.size > 1000) {
        const first = this.executedFunctionCalls.values().next().value;
        this.executedFunctionCalls.delete(first);
      }
      return true;
    };

    if (!callFunction || typeof callFunction !== 'object') {
      recordCompletedCall();
      const errResp = this.createRendererFunctionErrorResponse(functionCallId, {
        code: ErrorCodes.EXECUTION_ERROR,
        message: 'Missing callFunction in callRendererFunction',
      });
      this.dispatchOutbound(errResp);
      return errResp;
    }

    const fnName = callFunction['@call'] || callFunction.call || callFunction.name;
    if (!fnName) {
      recordCompletedCall();
      const errResp = this.createRendererFunctionErrorResponse(functionCallId, {
        code: ErrorCodes.EXECUTION_ERROR,
        message: 'Missing function name in callFunction',
      });
      this.dispatchOutbound(errResp);
      return errResp;
    }

    const surface = surfaceId ? this.surfaces.get(surfaceId) : null;
    const dataModel = surface ? surface.dataModel : {};
    const rawArgs = callFunction.args || {};
    const explicitCatalogId = callFunction['@catalogId'] !== undefined
      ? callFunction['@catalogId']
      : callFunction.catalogId;
    const hasExplicitCatalogId = explicitCatalogId !== undefined;

    const topEvalCtx = this._buildEvalCtx(surface, {
      surfaceId,
      catalogId: hasExplicitCatalogId ? explicitCatalogId : (surface ? surface.catalogId : null),
      caller: 'agent',
      allowUserActivation: false,
      explicitCallCatalogId: hasExplicitCatalogId,
    });
    const topAuth = resolveAndAuthorizeFunction(fnName, topEvalCtx);
    if (!topAuth.allowed) {
      recordCompletedCall();
      const errResp = this.createRendererFunctionErrorResponse(functionCallId, {
        code: ErrorCodes.INVALID_FUNCTION_CALL,
        message: topAuth.reason,
      });
      this.dispatchOutbound(errResp);
      return errResp;
    }

    const outerEffectiveCat = hasExplicitCatalogId ? explicitCatalogId : (surface ? surface.catalogId : undefined);
    const calledSpecs = collectCalledFunctionSpecs(rawArgs, outerEffectiveCat, []);
    const boundaryError = this._checkCallerBoundary(
      calledSpecs,
      surface ? surface.catalogId : undefined,
      surface,
      'agent',
      false,
      false
    );
    if (boundaryError) {
      recordCompletedCall();
      const errResp = this.createRendererFunctionErrorResponse(functionCallId, {
        code: ErrorCodes.INVALID_FUNCTION_CALL,
        message: boundaryError,
      });
      this.dispatchOutbound(errResp);
      return errResp;
    }

    const isCurrent = () => isSameEpoch() && (!surfaceId || this.surfaces.get(surfaceId) === surface);
    const catalogHandler = topAuth.ownerCatalog
      ? lookupCatalogHandler(topAuth.ownerCatalog, topAuth.normalizedName, fnName)
      : null;
    const handler = typeof catalogHandler === 'function'
      ? catalogHandler
      : this.rendererFunctions.get(fnName);
    if (!handler) {
      recordCompletedCall();
      const errResp = this.createRendererFunctionErrorResponse(functionCallId, {
        code: ErrorCodes.UNKNOWN_FUNCTION,
        message: `Renderer function '${fnName}' not found`,
      });
      this.dispatchOutbound(errResp);
      return errResp;
    }

    const finishCall = (isError, payload) => {
      if (!recordCompletedCall() || !isCurrent()) return null;
      const msg = isError
        ? this.createRendererFunctionErrorResponse(functionCallId, payload)
        : this.createRendererFunctionResponse(functionCallId, payload);
      this.dispatchOutbound(msg);
      return msg;
    };

    try {
      const argEvalCtx = this._buildEvalCtx(surface, {
        surfaceId,
        catalogId: hasExplicitCatalogId ? explicitCatalogId : (surface ? surface.catalogId : null),
        caller: 'agent',
        allowUserActivation: false,
        onBoundaryError: (reason) => {
          throw new A2UIError(ErrorCodes.INVALID_FUNCTION_CALL, reason);
        },
      });
      const args = resolveDeep(rawArgs, dataModel, null, 0, new WeakSet(), argEvalCtx);
      const result = typeof catalogHandler === 'function'
        ? catalogHandler(args, {
            engine: this,
            surfaceId,
            catalogId: topAuth.ownerCatalog.catalogId,
            dataModel,
            scope: null,
            caller: 'agent',
            allowUserActivation: false,
            argsResolved: true,
          })
        : handler(args, surfaceId, this);

      // Support asynchronous (Promise-returning) renderer functions
      if (result != null && typeof result.then === 'function') {
        return Promise.resolve(result)
          .then((asyncRes) => finishCall(false, asyncRes))
          .catch((err) => finishCall(true, err));
      }

      return finishCall(false, result);
    } catch (err) {
      return finishCall(true, err);
    }
  }

  callRendererFunction(payload) {
    const callData = (payload && payload.callRendererFunction) ? payload.callRendererFunction : payload;
    return this.executeRendererFunction(callData);
  }

  /**
   * Register render tree update listener
   */
  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Register lightweight surface invalidation listener (notified without forcing eager render-tree builds)
   */
  subscribeInvalidation(listener) {
    this.invalidationListeners.add(listener);
    return () => this.invalidationListeners.delete(listener);
  }

  _bumpSurfaceMutation(surface) {
    if (!surface) return;
    surface.mutationVersion = (surface.mutationVersion || 0) + 1;
    surface.lastRenderErrorVersion = -1;
    surface.instancesDirty = true;
  }

  _reportRenderError(surfaceId, err, expectedVersion = null) {
    const surface = this.surfaces.get(surfaceId);
    if (surface) {
      const currentVersion = surface.mutationVersion || 0;
      if (expectedVersion !== null && currentVersion !== expectedVersion) {
        return;
      }
      if (surface.lastRenderErrorVersion === currentVersion) {
        return;
      }
      surface.lastRenderErrorVersion = currentVersion;
    }
    const message = err && err.message ? err.message : String(err);
    console.error(`[A2UI] Failed to build render tree for surface '${surfaceId}':`, err);
    this.emitError(surfaceId, ErrorCodes.EXECUTION_ERROR, '/', message);
  }

  notify(surfaceId) {
    const shouldBuildEagerly =
      this.listeners.size > 0 ||
      (this.invalidationListeners.size === 0 && this.errorListeners.size > 0);

    if (shouldBuildEagerly) {
      const surface = this.surfaces.get(surfaceId);
      const startVersion = surface ? (surface.mutationVersion || 0) : null;
      let tree = null;
      try {
        tree = this.getRenderTree(surfaceId);
      } catch (err) {
        this._reportRenderError(surfaceId, err, startVersion);
      }

      if (this.listeners.size > 0) {
        for (const listener of this.listeners) {
          try {
            listener(surfaceId, tree);
          } catch (e) {
            console.error('Listener notify error:', e);
          }
        }
      }
    }

    if (this.invalidationListeners.size > 0) {
      const deleted = !this.surfaces.has(surfaceId);
      for (const listener of this.invalidationListeners) {
        try {
          listener(surfaceId, { deleted });
        } catch (e) {
          console.error('Invalidation listener error:', e);
        }
      }
    }
  }

  /**
   * Process single or multiple A2UI message streams
   */
  process(messages) {
    if (this._isDestroyed || !messages) return null;
    const initialList = Array.isArray(messages) ? messages : [messages];
    const msgs = [];
    // Walk array envelopes iteratively: spread can overflow the argument stack,
    // and recursive process() calls let hostile nested envelopes exhaust it too.
    const frames = [{ list: initialList, index: 0, version: undefined }];
    while (frames.length > 0) {
      const frame = frames[frames.length - 1];
      if (frame.index >= frame.list.length) {
        frames.pop();
        continue;
      }
      const m = frame.list[frame.index++];
      const inheritedVersion = (m && typeof m === 'object' && !Array.isArray(m) && m.version !== undefined)
        ? m.version
        : frame.version;
      if (m && typeof m === 'object' && Array.isArray(m.agent_to_renderer)) {
        if (frames.length > MAX_DEPTH) {
          this.emitError('unknown', ErrorCodes.VALIDATION_FAILED, '/agent_to_renderer', 'Envelope nesting exceeds maximum depth');
          continue;
        }
        frames.push({ list: m.agent_to_renderer, index: 0, version: inheritedVersion });
      } else if (m && typeof m === 'object' && !Array.isArray(m) && m.version === undefined && inheritedVersion !== undefined) {
        msgs.push(Object.assign({ version: inheritedVersion }, m));
      } else {
        msgs.push(m);
      }
    }

    const affectedSurfaces = new Set();
    const responses = [];

    for (const msg of msgs) {
      const res = this.processMessage(msg);
      if (typeof res === 'string') {
        affectedSurfaces.add(res);
      } else if (res && (res.rendererFunctionResponse || typeof res.then === 'function')) {
        responses.push(res);
      }
    }

    // Notify all affected surfaces in batch (CR-M4)
    for (const surfaceId of affectedSurfaces) {
      this.notify(surfaceId);
    }

    if (responses.length > 0) {
      const hasAsync = responses.some((r) => r && typeof r.then === 'function');
      if (hasAsync) {
        return responses.length === 1 ? responses[0] : Promise.all(responses);
      }
      return responses.length === 1 ? responses[0] : responses;
    }

    if (affectedSurfaces.size > 0) {
      return affectedSurfaces.size === 1
        ? Array.from(affectedSurfaces)[0]
        : Array.from(affectedSurfaces);
    }
    return null;
  }

  processMessage(msg) {
    if (this._isDestroyed) return null;
    if (!msg || typeof msg !== 'object') {
      this.emitError('unknown', ErrorCodes.VALIDATION_FAILED, '/', 'Invalid message: expected object');
      return null;
    }

    if (Array.isArray(msg.agent_to_renderer)) {
      return this.process(msg);
    }

    // Unpack top-level agent_to_renderer envelope if present
    const raw = (msg.agent_to_renderer && typeof msg.agent_to_renderer === 'object')
      ? msg.agent_to_renderer
      : msg;

    try {
      // 0. callRendererFunction
      if (raw.callRendererFunction) {
        return this.executeRendererFunction(raw.callRendererFunction);
      }

      // 0b. agentFunctionResponse
      if (raw.agentFunctionResponse) {
        return this.handleAgentFunctionResponse(raw.agentFunctionResponse);
      }

      // 1. createSurface
      if (raw.createSurface) {
        const { surfaceId, components, dataModel, sendDataModel, theme, protocolVersion } = raw.createSurface;
        const rawMsgVersion = msg.version !== undefined ? msg.version : raw.version;
        const normalizedMsgVersion = typeof rawMsgVersion === 'string' && rawMsgVersion.startsWith('v')
          ? rawMsgVersion.slice(1)
          : rawMsgVersion;
        const effectiveProtocolVersion = protocolVersion !== undefined ? protocolVersion : normalizedMsgVersion;
        const catalogId = raw.createSurface['@catalogId'] !== undefined
          ? raw.createSurface['@catalogId'] : raw.createSurface.catalogId;
        const rawCatalogIds = raw.createSurface['@catalogIds'] !== undefined
          ? raw.createSurface['@catalogIds'] : raw.createSurface.catalogIds;
        if (!surfaceId) {
          this.emitError('unknown', ErrorCodes.VALIDATION_FAILED, '/createSurface/surfaceId', 'surfaceId is required');
          return null;
        }

        if (theme && typeof theme === 'object' && this.warnDeprecatedTheme) {
          console.warn('[A2UI] createSurface.theme is deprecated; prefer catalog-level styling tokens.');
        }

        if (this.strictCatalog && catalogId) {
          const cat = this._resolveCatalogRecord(catalogId);
          if (!cat || (cat.isBuiltin && effectiveProtocolVersion && effectiveProtocolVersion !== cat.protocolVersion)) {
            this.emitError(surfaceId, ErrorCodes.VALIDATION_FAILED, '/createSurface/catalogId', `CatalogError: Unknown catalog '${catalogId}'`);
            return null;
          }
        }
        if (this.strictCatalog && Array.isArray(rawCatalogIds)) {
          for (const cid of rawCatalogIds) {
            if (!cid) continue;
            const cat = this._resolveCatalogRecord(cid);
            if (!cat || (cat.isBuiltin && effectiveProtocolVersion && effectiveProtocolVersion !== cat.protocolVersion)) {
              this.emitError(surfaceId, ErrorCodes.VALIDATION_FAILED, '/createSurface/catalogIds', `CatalogError: Unknown catalog '${cid}'`);
              return null;
            }
          }
        }

        let surface = this.surfaces.get(surfaceId);
        if (!surface) {
          const catalogIds = new Set(Array.isArray(rawCatalogIds) ? rawCatalogIds : []);
          if (catalogId) catalogIds.add(catalogId);
          surface = {
            surfaceId,
            catalogId,
            catalogIds,
            explicitCatalogIds: new Set(catalogIds),
            ...(effectiveProtocolVersion !== undefined ? { protocolVersion: effectiveProtocolVersion } : {}),
            components: new Map(),
            instances: new Map(),
            dataModel: {},
            rootId: 'root',
            sendDataModel: Boolean(sendDataModel),
            reportedUnknown: new Set(),
            reportedConflicts: new Set(),
            theme: theme && typeof theme === 'object' ? theme : null,
          };
          this.surfaces.set(surfaceId, surface);
        } else {
          if (!surface.catalogIds) {
            surface.catalogIds = new Set();
            if (surface.catalogId) surface.catalogIds.add(surface.catalogId);
          }
          if (!surface.explicitCatalogIds) {
            surface.explicitCatalogIds = new Set();
            if (surface.catalogId) surface.explicitCatalogIds.add(surface.catalogId);
          }
          if (catalogId !== undefined) {
            surface.catalogId = catalogId;
            if (catalogId) {
              surface.catalogIds.add(catalogId);
              surface.explicitCatalogIds.add(catalogId);
            }
          }
          if (Array.isArray(rawCatalogIds)) {
            for (const cid of rawCatalogIds) {
              surface.catalogIds.add(cid);
              if (cid) surface.explicitCatalogIds.add(cid);
            }
          }
          if (effectiveProtocolVersion !== undefined) {
            surface.protocolVersion = effectiveProtocolVersion;
          }
          if (sendDataModel !== undefined) {
            surface.sendDataModel = Boolean(sendDataModel);
          }
          if (theme && typeof theme === 'object') {
            surface.theme = theme;
          }
        }
        // Propagate any already-registered compatible catalogs (matching protocolVersion, compatibleCatalogIds, or propagateToAllSurfaces)
        for (const [cid, cat] of this.catalogs.entries()) {
          const versionMatch =
            cat.protocolVersion !== undefined &&
            surface.protocolVersion !== undefined &&
            cat.protocolVersion === surface.protocolVersion;
          const compatMatch =
            Array.isArray(cat.compatibleCatalogIds) &&
            cat.compatibleCatalogIds.some((id) => surface.catalogId === id || surface.catalogIds.has(id));
          if (cat.propagateToAllSurfaces || versionMatch || compatMatch) {
            surface.catalogIds.add(cid);
          }
        }
        if (!surface.reportedUnknown) {
          surface.reportedUnknown = new Set();
        }
        if (!surface.reportedConflicts) {
          surface.reportedConflicts = new Set();
        }

        // Support components and dataModel bundled with createSurface (CR-H4)
        if (dataModel && typeof dataModel === 'object') {
          const safeData = {};
          for (const [k, v] of Object.entries(dataModel)) {
            if (k !== '__proto__' && k !== 'prototype' && k !== 'constructor') {
              safeData[k] = v;
            }
          }
          surface.dataModel = Object.assign({}, surface.dataModel, safeData);
        }
        if (Array.isArray(components)) {
          this._ingestComponents(surface, components);
        }
        this._bumpSurfaceMutation(surface);
        return surfaceId;
      }

      // 2. updateComponents
      if (raw.updateComponents) {
        const { surfaceId, components } = raw.updateComponents;
        const surface = this.surfaces.get(surfaceId);
        if (!surface) {
          this.emitError(surfaceId || 'unknown', ErrorCodes.VALIDATION_FAILED, '/', `Surface '${surfaceId}' not found`);
          return null;
        }

        if (Array.isArray(components)) {
          this._ingestComponents(surface, components);
        }
        this._bumpSurfaceMutation(surface);
        return surfaceId;
      }

      // 3. updateDataModel
      if (raw.updateDataModel) {
        const { surfaceId, path, value, data } = raw.updateDataModel;
        const surface = this.surfaces.get(surfaceId);
        if (!surface) {
          this.emitError(surfaceId || 'unknown', ErrorCodes.VALIDATION_FAILED, '/', `Surface '${surfaceId}' not found`);
          return null;
        }

        const modelPayload = value !== undefined ? value : data;

        // Root update handling: explicit root pointer ("/" or "") replaces root,
        // while omitted path safely merges top-level object fields.
        if (!path || path === '/') {
          if (path === '/' || path === '') {
            surface.dataModel = modelPayload == null ? {} : modelPayload;
          } else if (modelPayload && typeof modelPayload === 'object' && !Array.isArray(modelPayload)) {
            surface.dataModel = Object.assign({}, surface.dataModel, modelPayload);
          } else {
            console.warn(`[A2UI] Ignored primitive root update on surface '${surfaceId}' to prevent dataModel wipeout.`);
          }
          this._bumpSurfaceMutation(surface);
          return surfaceId;
        }

        const segs = parsePointer(path);
        try {
          surface.dataModel = setIn(surface.dataModel, segs, modelPayload);
          this._bumpSurfaceMutation(surface);
        } catch (err) {
          console.error(`[A2UI] updateDataModel error on path '${path}':`, err);
          this.emitError(surfaceId, ErrorCodes.EXECUTION_ERROR, path, err.message || String(err));
        }
        return surfaceId;
      }

      // 4. deleteSurface
      if (raw.deleteSurface) {
        const surfaceId = typeof raw.deleteSurface === 'string'
          ? raw.deleteSurface
          : (raw.deleteSurface.surfaceId || null);
        if (surfaceId) {
          this._rejectPendingCalls(ErrorCodes.SURFACE_DELETED, (p) => p.surfaceId === surfaceId);
          this.surfaces.delete(surfaceId);
        }
        return surfaceId;
      }

      this.emitError('unknown', ErrorCodes.VALIDATION_FAILED, '/', 'Unknown or unsupported message type');
      return null;
    } catch (err) {
      const sId = (raw?.createSurface?.surfaceId || raw?.updateComponents?.surfaceId || raw?.updateDataModel?.surfaceId || raw?.deleteSurface?.surfaceId || raw?.callRendererFunction?.surfaceId) || 'unknown';
      this.emitError(sId, ErrorCodes.EXECUTION_ERROR, '/', err.message || String(err));
      return null;
    }
  }

  /**
   * Recursively build render tree for WeChat MiniProgram template layer
   */
  getRenderTree(surfaceId) {
    const surface = this.surfaces.get(surfaceId);
    if (!surface) return null;

    // Strict spec: cache until root component arrives; avoid rendering broken tree (CR-H4)
    if (!surface.components.has('root')) {
      return null;
    }

    // Build instances into local map first; commit only after full traversal succeeds for unchanged surface
    const startVersion = surface.mutationVersion || 0;
    const nextInstances = new Map();
    const dataModel = surface.dataModel;
    const treeCheckState = { visiting: new Set(), cache: new Map(), depth: 0 };
    const ancestors = new Set();
    let nodeCount = 0;

    const buildNode = (componentId, depth = 0, scope = null, instanceSuffix = '') => {
      if (!componentId) return null;

      // Total node limit to prevent DAG explosion (CR-N3)
      if (nodeCount >= MAX_TOTAL_NODES) {
        return null;
      }

      // Max depth and ancestor cycle detection based on (componentId @ scoped data path) (CR-N2)
      const scopePath = scope && Array.isArray(scope.base) ? toPointer(scope.base) : '/';
      const ancestorKey = `${componentId}@${scopePath}`;
      if (depth > MAX_DEPTH || ancestors.has(ancestorKey)) {
        return null;
      }

      const comp = surface.components.get(componentId);
      if (!comp) return null;

      const compCatalogId = comp['@catalogId'] !== undefined ? comp['@catalogId'] : comp.catalogId;
      const evalCtx = this._buildEvalCtx(surface, {
        catalogId: compCatalogId || surface.catalogId,
        scope,
        caller: 'renderer',
        allowUserActivation: false,
        checkState: treeCheckState,
      });

      nodeCount++;
      ancestors.add(ancestorKey);
      try {
        const instanceId = instanceSuffix ? `${comp.id}_${instanceSuffix}` : comp.id;

        // Register instance into staged map until whole tree succeeds
        nextInstances.set(instanceId, { comp, scope });

        const node = {
          id: instanceId,
          uiKey: encodeUiKey(instanceId),
          sourceId: comp.id,
          component: comp.component,
          variant: comp.variant || 'default',
          align: comp.align || 'start',
          justify: comp.justify || 'start',
          fit: comp.fit || 'contain',
          depth,
          children: [],
        };

        // Extract flex layout properties: weight mapped to flex-grow, unassigned defaults to flex: 0 0 auto
        node.ownWidth = OWN_WIDTH_COMPONENTS.has(comp.component) ||
          (comp.component === 'Image' && OWN_WIDTH_IMAGE_VARIANTS.has(comp.variant));

        if (comp.weight !== undefined && !isNaN(Number(comp.weight))) {
          let w = Number(comp.weight);
          if (w < 0) w = 0;
          if (w > 10000) w = 10000;
          node.weight = w;
          node.flexStyle = `flex: ${node.weight} 1 0%; min-width: 0;`;
        } else {
          node.weight = undefined;
          node.flexStyle = 'flex: 0 0 auto;';
        }

        // Dynamically resolve text and common properties with scope
        for (let i = 0; i < RESOLVABLE_PROPS.length; i++) {
          const p = RESOLVABLE_PROPS[i];
          if (comp[p] !== undefined) {
            const resolved = resolveValue(comp[p], dataModel, scope, evalCtx);
            node[p] = DYNAMIC_STRING_PROPS.has(p) ? coerceDynamicString(resolved) : resolved;
          }
        }

        // A2UI 1.0 component envelope properties with deep binding resolution
        if (comp['@catalogId'] !== undefined || comp.catalogId !== undefined) {
          const catVal = comp['@catalogId'] !== undefined ? comp['@catalogId'] : comp.catalogId;
          node.catalogId = coerceDynamicString(resolveValue(catVal, dataModel, scope, evalCtx));
        }
        if (comp['@accessibility'] !== undefined || comp.accessibility !== undefined) {
          const a11yVal = comp['@accessibility'] !== undefined ? comp['@accessibility'] : comp.accessibility;
          const resolvedA11y = resolveDeep(a11yVal, dataModel, scope, 0, undefined, evalCtx);
          if (resolvedA11y && typeof resolvedA11y === 'object') {
            const clonedA11y = Object.assign({}, resolvedA11y);
            if (clonedA11y.label !== undefined) {
              clonedA11y.label = coerceDynamicString(clonedA11y.label);
            }
            if (clonedA11y.description !== undefined) {
              clonedA11y.description = coerceDynamicString(clonedA11y.description);
            }
            node.accessibility = clonedA11y;
          } else {
            node.accessibility = resolvedA11y;
          }
        }
        if (comp['@metadata'] !== undefined || comp.metadata !== undefined) {
          const metaVal = comp['@metadata'] !== undefined ? comp['@metadata'] : comp.metadata;
          node.metadata = resolveDeep(metaVal, dataModel, scope, 0, undefined, evalCtx);
        }
        if (comp.visible !== undefined) {
          node.visible = toBool(resolveValue(comp.visible, dataModel, scope, evalCtx));
        }

        let boundPaths = null;

        // Detect and flag custom extension components (micro-level generics mechanism)
        const isCustomComponent = this.customComponents.has(comp.component) || !KNOWN_COMPONENTS.has(comp.component);
        if (isCustomComponent && comp.component !== 'Surface' && comp.component !== 'View') {
          node.isCustom = true;
          node.props = Object.create(null);

          for (const [propKey, propVal] of Object.entries(comp)) {
            if (propKey === '__proto__' || propKey === 'constructor' || propKey === 'prototype') {
              continue;
            }
            if (!ENGINE_RESERVED_PROPS.has(propKey)) {
              const propPointer = extractBoundPointer(propVal, scope);
              if (propPointer) {
                if (!boundPaths) boundPaths = Object.create(null);
                boundPaths[propKey] = propPointer;
              }
              const resolvedVal = (propKey === 'actions' || propKey === 'options') && Array.isArray(propVal)
                ? resolveActionItemList(propVal, dataModel, scope, evalCtx)
                : resolveDeep(propVal, dataModel, scope, 0, undefined, evalCtx);
              node.props[propKey] = resolvedVal;
              // Flatten to top of node to simplify WXML template data binding
              if (node[propKey] === undefined) {
                node[propKey] = resolvedVal;
              }
            }
          }
        }

        // Lightweight Markdown heading parsing (Flutter alignment: fallback when no variant is specified)
        if (node.component === 'Text' && typeof node.text === 'string') {
          if (!node.variant || node.variant === 'default') {
            if (!node.text.includes('\n')) {
              if (node.text.startsWith('# ')) {
                node.variant = 'h1';
                node.text = node.text.replace(/^#\s+/, '');
              } else if (node.text.startsWith('## ')) {
                node.variant = 'h2';
                node.text = node.text.replace(/^##\s+/, '');
              } else if (node.text.startsWith('### ')) {
                node.variant = 'h3';
                node.text = node.text.replace(/^###\s+/, '');
              } else if (node.text.startsWith('#### ')) {
                node.variant = 'h4';
                node.text = node.text.replace(/^####\s+/, '');
              } else if (node.text.startsWith('##### ')) {
                node.variant = 'h5';
                node.text = node.text.replace(/^#####\s+/, '');
              }
            }
          }

          // Rich-text Markdown detection and rendering (CR spec)
          if (hasMarkdown(node.text)) {
            node.richHtml = parseMarkdown(node.text);
          }
        }

        // Button variant normalization: supports 'default', 'primary', 'borderless', 'outlined'
        if (node.component === 'Button') {
          if (!comp.variant) {
            node.variant = node.variant || 'default';
          }
        }

        // Video posterUrl <-> poster normalization (v1.0 posterUrl or legacy poster)
        if (node.component === 'Video') {
          const rawPoster = comp.posterUrl !== undefined ? comp.posterUrl : comp.poster;
          if (rawPoster !== undefined) {
            const resolvedPoster = coerceDynamicString(resolveValue(rawPoster, dataModel, scope, evalCtx));
            node.posterUrl = resolvedPoster;
            node.poster = resolvedPoster;
          }
        }

        // Divider axis normalization ('horizontal' | 'vertical', default 'horizontal')
        if (node.component === 'Divider') {
          const rawAxis = comp.axis !== undefined
            ? coerceDynamicString(resolveValue(comp.axis, dataModel, scope, evalCtx))
            : 'horizontal';
          node.axis = rawAxis === 'vertical' ? 'vertical' : 'horizontal';
        }

        // Icon glyph symbol & svgPath mapping (aligned with Basic Catalog 58+ standard icons)
        if (node.component === 'Icon') {
          if (node.name && typeof node.name === 'object' && node.name.svgPath !== undefined) {
            const resolvedSvgPath = coerceDynamicString(resolveValue(node.name.svgPath, dataModel, scope, evalCtx));
            const safeSvgPath = typeof resolvedSvgPath === 'string'
              ? resolvedSvgPath.replace(/[^0-9a-zA-Z\s.,+-]/g, '').trim()
              : '';
            node.svgPath = safeSvgPath;
            const svgXml = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor"><path d="${safeSvgPath}"/></svg>`;
            node.svgDataUri = `data:image/svg+xml;utf8,${encodeURIComponent(svgXml)}`;
            node.iconGlyph = '';
          } else {
            if (node.name !== undefined) {
              node.name = coerceDynamicString(node.name);
            }
            const iconName = String(node.name || '');
            node.iconGlyph = ICON_MAP[iconName] || ICON_MAP_LOWER[iconName.toLowerCase()] || '✦';
          }
        } else if (node.name !== undefined) {
          node.name = coerceDynamicString(node.name);
        }

        // value and valuePath resolution (calculates absolute JSON Pointer for two-way binding)
        if (comp.value !== undefined) {
          node.value = resolveValue(comp.value, dataModel, scope, evalCtx);
          const valPointer = extractBoundPointer(comp.value, scope);
          if (valPointer) {
            if (!boundPaths) boundPaths = Object.create(null);
            boundPaths.value = valPointer;
            node.valuePath = valPointer;
          }
        }
        if (typeof comp.valuePath === 'string' && comp.valuePath.length > 0) {
          const segs = resolveSegs(comp.valuePath, scope);
          if (!segs.some((s) => s === '__proto__' || s === 'prototype' || s === 'constructor')) {
            node.valuePath = toPointer(segs);
          }
        }

        // CheckBox specific (spec supports boolean state in value or checked)
        if (comp.checked !== undefined) {
          node.checked = toBool(resolveValue(comp.checked, dataModel, scope, evalCtx));
          const chkPointer = extractBoundPointer(comp.checked, scope);
          if (chkPointer) {
            if (!boundPaths) boundPaths = Object.create(null);
            boundPaths.checked = chkPointer;
            if (!node.valuePath) {
              node.valuePath = chkPointer;
            }
          }
        } else if (comp.component === 'CheckBox' && node.value !== undefined) {
          node.checked = toBool(node.value);
        }

        if (boundPaths) {
          if (!node.valuePath) {
            for (let i = 0; i < FALLBACK_VALUE_PATH_PROPS.length; i++) {
              const p = FALLBACK_VALUE_PATH_PROPS[i];
              if (boundPaths[p]) {
                node.valuePath = boundPaths[p];
                break;
              }
            }
          }
          node.boundPaths = boundPaths;
        }

        // Slider specific (spec is steps, fallback to step; avoid coercing DateTimeInput string min/max or losing 0)
        if (comp.component !== 'DateTimeInput') {
          if (comp.min !== undefined) node.min = parseFiniteNum(comp.min, 0, dataModel, scope, evalCtx);
          if (comp.max !== undefined) node.max = parseFiniteNum(comp.max, 100, dataModel, scope, evalCtx);
          const stepVal = comp.steps !== undefined ? comp.steps : comp.step;
          if (stepVal !== undefined) node.step = parseFiniteNum(stepVal, 1, dataModel, scope, evalCtx);
        }

        // ChoicePicker / Select / Chips options (avoid re-evaluating .action in custom options)
        if (comp.options !== undefined && !(node.isCustom && node.options !== undefined)) {
          node.options = Array.isArray(comp.options)
            ? resolveActionItemList(comp.options, dataModel, scope, evalCtx)
            : resolveDeep(comp.options, dataModel, scope, 0, undefined, evalCtx);
        }
        if (comp.component === 'ChoicePicker') {
          node.filterable = toBool(resolveValue(comp.filterable, dataModel, scope, evalCtx));
        }
        if (comp.component === 'ChoicePicker' && Array.isArray(node.options)) {
          // Official v1.0 spec: variant = "multipleSelection" | "mutuallyExclusive"
          // Backward compatibility: comp.mutuallyExclusive (boolean)
          const isMulti = comp.variant === 'multipleSelection' || comp.mutuallyExclusive === false;
          node.mutuallyExclusive = !isMulti;
          node.variant = isMulti ? 'multipleSelection' : 'mutuallyExclusive';
          // Official v1.0: displayStyle = "checkbox" | "chips" | "picker"
          node.displayStyle = comp.displayStyle || (isMulti ? 'checkbox' : 'picker');

          // Normalize options to uniform { label, value } format (supports string/number/object items)
          const rawVal = node.value;
          const currentVals = Array.isArray(rawVal)
            ? rawVal.map(String)
            : (rawVal !== undefined && rawVal !== null && rawVal !== '' ? [String(rawVal)] : []);
          node.selectedValues = currentVals;

          node.options = node.options.map((opt) => {
            let label = '';
            let value = '';
            let hasExplicitValue = false;
            if (typeof opt === 'object' && opt !== null) {
              label = opt.label !== undefined ? String(opt.label) : (opt.value !== undefined ? String(opt.value) : '');
              if (opt.value !== undefined) {
                value = opt.value;
                hasExplicitValue = true;
              } else {
                value = opt.label;
              }
            } else {
              label = String(opt);
              value = opt;
            }
            const selected = currentVals.includes(String(value)) || (!hasExplicitValue && currentVals.includes(label));
            return { label, value, selected };
          });

          const targetVal = currentVals[0];
          let foundIdx = -1;
          if (targetVal !== undefined && targetVal !== null) {
            foundIdx = node.options.findIndex(
              (opt) => String(opt.value) === String(targetVal)
            );
            if (foundIdx < 0) {
              foundIdx = node.options.findIndex(
                (opt) => String(opt.label) === String(targetVal)
              );
            }
          }
          node.selectedIndex = foundIdx >= 0 ? foundIdx : 0;
          if (foundIdx >= 0) {
            node.displayLabel = node.options[foundIdx].label;
          } else {
            node.displayLabel = targetVal !== undefined && targetVal !== null && targetVal !== '' ? String(targetVal) : 'Please select';
          }
          // ChoicePicker maintains uniform array structure (L1)
          node.isChoiceArray = true;
        }

        // DateTimeInput specific (CR-C5 & M5: full support for enableDate, enableTime, min/max bounds, and ISO to local time)
        if (comp.component === 'DateTimeInput') {
          node.enableDate = comp.enableDate !== false;
          node.enableTime = Boolean(comp.enableTime);
          const rawDateStr = node.value ? String(node.value) : '';
          node.rawIsoValue = rawDateStr;
          let tz = 'Z';
          if (rawDateStr.endsWith('Z')) {
            tz = 'Z';
          } else {
            const matchTz = rawDateStr.match(/([+-]\d{2}:?\d{2})$/);
            if (matchTz) tz = matchTz[1];
          }
          node.timezone = tz;

          const parsedVal = parseDateTimeParts(rawDateStr);
          node.dateValue = parsedVal.date;
          node.timeValue = parsedVal.time;
          node.timeSec = parsedVal.timeSec;
          node.isIso = parsedVal.isIso;

          if (comp.min !== undefined) {
            const minVal = coerceDynamicString(resolveValue(comp.min, dataModel, scope, evalCtx));
            node.min = minVal;
            const minParts = parseDateTimeParts(minVal);
            node.minDate = minParts.date;
            node.boundMinDate = minParts.date;
            node.boundMinTime = minParts.time;
            node.minTime = (!node.enableDate || !minParts.date || !parsedVal.date || parsedVal.date === minParts.date)
              ? minParts.time
              : '';
          }
          if (comp.max !== undefined) {
            const maxVal = coerceDynamicString(resolveValue(comp.max, dataModel, scope, evalCtx));
            node.max = maxVal;
            const maxParts = parseDateTimeParts(maxVal);
            node.maxDate = maxParts.date;
            node.boundMaxDate = maxParts.date;
            node.boundMaxTime = maxParts.time;
            node.maxTime = (!node.enableDate || !maxParts.date || !parsedVal.date || parsedVal.date === maxParts.date)
              ? maxParts.time
              : '';
          }
        }

        // Action binding (lightweight data only, no parent chain, avoids memory bloat, CR-N7 / CR-14)
        if (comp.action) {
          node.action = comp.action;
          if (scope && typeof scope === 'object') {
            if ('data' in scope) {
              node.scopeData = scope.data;
            } else if ('parent' in scope) {
              const { parent: _parent, ...cleanScope } = scope;
              node.scopeData = cleanScope;
            } else {
              node.scopeData = scope;
            }
          } else if (scope !== undefined && scope !== null) {
            node.scopeData = scope;
          }
        }

        // Validation checks and Button disabled state (CR-N6 / CR-4: failed check sets disabled: true on Button; extracts first failed check message as validationError on input fields, does not disable input)
        let disabled = false;
        if (comp.disabled !== undefined) {
          disabled = toBool(resolveValue(comp.disabled, dataModel, scope, evalCtx));
        }
        if (comp['@checks'] !== undefined || comp.checks !== undefined) {
          const checkRes = this._evaluateComponentChecks(surface, comp, scope, evalCtx);
          if (checkRes.resolvedChecks.length > 0) {
            node.checks = checkRes.resolvedChecks;
            if (!checkRes.valid) {
              node.validationError = checkRes.validationError;
              // Only Button is disabled on failed check; input fields allow editing to fix validation
              if (comp.component === 'Button') {
                disabled = true;
              }
            }
          }
        }
        if (disabled) {
          node.disabled = true;
        }

        // ================= Child Recursion & ChildList Template Expansion =================

        // Case A: Static array children ["id1", "id2"]
        if (Array.isArray(comp.children)) {
          for (let i = 0; i < comp.children.length; i++) {
            if (nodeCount >= MAX_TOTAL_NODES) break;
            const childNode = buildNode(comp.children[i], depth + 1, scope, instanceSuffix);
            if (childNode) {
              node.children.push(childNode);
            }
          }
        }
        // Case B: Single child "id1"
        else if (comp.child) {
          const childNode = buildNode(comp.child, depth + 1, scope, instanceSuffix);
          if (childNode) {
            node.children.push(childNode);
          }
        }
        // Case C: Dynamic list template object {"@path": "/restaurants", "componentId": "restaurant_card"}
        else if (comp.children && typeof comp.children === 'object' && (comp.children.componentId || comp.children['@componentId'])) {
          const listPath = comp.children['@path'] !== undefined ? comp.children['@path'] : comp.children.path;
          const templateCompId = comp.children['@componentId'] !== undefined ? comp.children['@componentId'] : comp.children.componentId;
          const listSegs = resolveSegs(listPath, scope);
          const listData = getIn(dataModel, listSegs);

          if (Array.isArray(listData)) {
            let baseScopeId = '';
            if (listSegs.length > 0) {
              baseScopeId = listSegs.map((s) => String(s).replace(/~/g, '~0').replace(/:/g, '~1')).join(':');
            }
            for (let index = 0; index < listData.length; index++) {
              if (nodeCount >= MAX_TOTAL_NODES) break;
              if (!(index in listData)) continue;
              const item = listData[index];
              const itemScope = {
                base: listSegs.concat(String(index)),
                index,
                data: item,
                parent: scope,
              };
              // Security isolation: do not Object.assign(itemScope, item), prevents overwriting engine scope (CR-1)

              // Unique collision-resistant instance ID suffix (CR-N4 / OPT-2)
              const scopeId = baseScopeId ? `${baseScopeId}:${index}` : String(index);
              const childSuffix = instanceSuffix
                ? (scopeId.startsWith(`${instanceSuffix}:`) ? scopeId : `${instanceSuffix}_${scopeId}`)
                : scopeId;

              const childNode = buildNode(templateCompId, depth + 1, itemScope, childSuffix);
              if (childNode) {
                node.children.push(childNode);
              }
            }
          }
        }

        // Case D: Tabs container resolution (keeps children aligned with tabs indices, CR-N7)
        if (Array.isArray(comp.tabs)) {
          node.tabs = comp.tabs.map((tab, tIdx) => {
            const tabTitle = coerceDynamicString(resolveValue(tab.title, dataModel, scope, evalCtx)) || `Tab ${tIdx + 1}`;
            let contentNode = null;
            if (tab.child) {
              contentNode = buildNode(tab.child, depth + 1, scope, `${instanceSuffix}_tab_${tIdx}`);
            }
            // Placeholder node for missing child to maintain index alignment (CR-N7)
            const finalTabNode = contentNode || {
              id: `${tab.child || 'empty'}_tab_${tIdx}`,
              component: 'View',
              children: [],
              text: '',
            };
            node.children.push(finalTabNode);
            return {
              title: tabTitle,
              childId: tab.child,
              childIndex: tIdx,
            };
          });
          node.activeTab = comp.activeTab || 0;
        }

        // Case E: Modal trigger and content resolution (CR-15: named field storage)
        if (comp.component === 'Modal' || comp.trigger || comp.content) {
          if (comp.trigger) {
            const trigNode = buildNode(comp.trigger, depth + 1, scope, `${instanceSuffix}_modal_trig`);
            if (trigNode) {
              node.triggerNode = trigNode;
              node.children.push(trigNode);
            }
          }
          if (comp.content) {
            const cntNode = buildNode(comp.content, depth + 1, scope, `${instanceSuffix}_modal_cnt`);
            if (cntNode) {
              node.contentNode = cntNode;
              // Push contentNode to children[1] only if triggerNode exists to prevent misaligned indices:
              if (node.triggerNode) {
                node.children.push(cntNode);
              }
            }
          }
        }

        // Row flex layout optimization:
        // 1. When Row specifies spaceBetween, center, end, spaceAround, spaceEvenly and children lack explicit weight,
        //    children should maintain content-adaptive width (flex: 0 0 auto) rather than forced flex: 1 1 0%,
        //    allowing free space to distribute properly along the main axis.
        // 2. When Row is default (start or unspecified) and children lack explicit weight, if a child contains Column,
        //    Column should fill available space (width: 100% per spec), keeping fixed headers and right-hand endpoints at opposite ends.
        if (comp.component === 'Row' && node.children && node.children.length > 0) {
          const isDistributed = DISTRIBUTED_JUSTIFY_SET.has(node.justify);
          const hasWeightedChild = node.children.some((c) => c.weight !== undefined);
          if (isDistributed && !hasWeightedChild) {
            for (let i = 0; i < node.children.length; i++) {
              const c = node.children[i];
              if (c.weight === undefined) {
                c.flexStyle = 'flex: 0 0 auto;';
              }
            }
          } else if (!isDistributed) {
            for (let i = 0; i < node.children.length; i++) {
              const c = node.children[i];
              if (c.component === 'Column' && c.weight === undefined) {
                c.flexStyle = 'flex: 1 1 0%; min-width: 0;';
              }
            }
          }
        }

        return node;
      } finally {
        ancestors.delete(ancestorKey);
      }
    };

    const rootNode = buildNode('root', 0, null, '');
    if (
      !this._isDestroyed &&
      this.surfaces.get(surfaceId) === surface &&
      (surface.mutationVersion || 0) === startVersion
    ) {
      surface.instances = nextInstances;
      surface.instancesDirty = false;
    }
    if (rootNode && surface.theme) {
      rootNode.theme = surface.theme;
    }
    return rootNode;
  }

  /**
   * Resolves a surface component & optional scoped instance by instanceId
   */
  _resolveComponentInstance(surfaceId, instanceId) {
    const surface = this.surfaces.get(surfaceId);
    if (!surface) return null;

    if (surface.instancesDirty) {
      const startVersion = surface.mutationVersion || 0;
      try {
        this.getRenderTree(surfaceId);
      } catch (err) {
        this._reportRenderError(surfaceId, err, startVersion);
        return null;
      }
      const currentSurface = this.surfaces.get(surfaceId);
      if (this._isDestroyed || currentSurface !== surface || (currentSurface.mutationVersion || 0) !== startVersion) {
        return null;
      }
    }

    const inst = surface.instances.get(instanceId);
    let comp = inst ? inst.comp : surface.components.get(instanceId);
    if (!comp && typeof instanceId === 'string') {
      let longestMatch = '';
      for (const [id, c] of surface.components) {
        if (instanceId.startsWith(id + '_') && id.length > longestMatch.length) {
          longestMatch = id;
          comp = c;
        }
      }
    }
    return { surface, inst, comp };
  }

  /**
   * Creates standard A2UI v1.0 client event structure (Renderer-to-Agent, CR-C1)
   */
  createActionMessage(surfaceId, instanceId, customContext = null, actionOverride = null) {
    const resolved = this._resolveComponentInstance(surfaceId, instanceId);
    if (!resolved || !resolved.comp) return null;
    const { surface, inst, comp } = resolved;
    const actionDef = actionOverride || comp.action;
    if (!actionDef) return null;

    const eventDef = actionDef.event || actionDef;
    const eventName = eventDef.name || 'click';
    const rawContext = eventDef.context || {};
    const scope = inst ? inst.scope : null;
    const compCatalogId = comp['@catalogId'] !== undefined ? comp['@catalogId'] : comp.catalogId;
    const evalCtx = this._buildEvalCtx(surface, {
      catalogId: compCatalogId || surface.catalogId,
      scope,
      caller: 'renderer',
      allowUserActivation: false,
    });

    const resolvedContext = resolveDeep(rawContext, surface.dataModel, scope, 0, new WeakSet(), evalCtx);
    const mergedContext = (customContext && typeof customContext === 'object')
      ? Object.assign({}, resolvedContext, customContext)
      : resolvedContext;

    const action = {
      name: eventName,
      surfaceId,
      sourceComponentId: comp.id,
      timestamp: new Date().toISOString(),
      context: mergedContext,
    };

    const rawUserMessage = eventDef.userMessage != null ? eventDef.userMessage : actionDef.userMessage;
    if (rawUserMessage != null) {
      action.userMessage = coerceDynamicString(resolveValue(rawUserMessage, surface.dataModel, scope, evalCtx));
    }

    if (surface.sendDataModel && surface.dataModel !== undefined) {
      // Deep copy isolated data model snapshot to prevent async mutations (CR-13)
      action.dataModel = JSON.parse(JSON.stringify(surface.dataModel));
    }

    if (comp['@catalogId'] !== undefined || comp.catalogId !== undefined) {
      action.catalogId = comp['@catalogId'] !== undefined ? comp['@catalogId'] : comp.catalogId;
    }

    return this.wrapOutbound('action', action);
  }

  /**
   * Execute component Action (supports v1.0 Action.functionCall under user activation, or delegates Action.event)
   */
  executeAction(surfaceId, instanceId, customContext = null, actionOverride = null) {
    const resolved = this._resolveComponentInstance(surfaceId, instanceId);
    if (!resolved || !resolved.comp) return null;
    const { surface, inst, comp } = resolved;

    const actionDef = actionOverride || comp.action;
    if (!actionDef) return null;
    if (actionDef.functionCall && typeof actionDef.functionCall === 'object') {
      const fc = actionDef.functionCall;
      const fnName = fc['@call'] !== undefined ? fc['@call'] : (fc.call !== undefined ? fc.call : fc.name);
      if (!fnName) return null;

      const scope = inst ? inst.scope : null;
      const compCatalogId = comp['@catalogId'] !== undefined ? comp['@catalogId'] : comp.catalogId;
      const explicitCatalogId = fc['@catalogId'] !== undefined ? fc['@catalogId'] : fc.catalogId;
      const hasExplicitCallCat = explicitCatalogId !== undefined;
      const outerErr = this._checkCallerBoundary(
        [{ fnName, catalogId: hasExplicitCallCat ? explicitCatalogId : compCatalogId, isExplicitCatalog: hasExplicitCallCat }],
        compCatalogId,
        surface,
        'renderer',
        true,
        false
      );
      if (outerErr) {
        this.emitError(surfaceId, ErrorCodes.INVALID_FUNCTION_CALL, `/components/${comp.id}/action/functionCall`, outerErr);
        return null;
      }
      const nestedInheritedCat = hasExplicitCallCat ? explicitCatalogId : (compCatalogId || surface.catalogId);
      const nestedSpecs = collectCalledFunctionSpecs(fc.args || {}, nestedInheritedCat, []);
      const nestedErr = this._checkCallerBoundary(
        nestedSpecs,
        compCatalogId,
        surface,
        'renderer',
        true,
        false
      );
      if (nestedErr) {
        this.emitError(surfaceId, ErrorCodes.INVALID_FUNCTION_CALL, `/components/${comp.id}/action/functionCall`, nestedErr);
        return null;
      }

      let caughtBoundary = null;
      const evalCtx = this._buildEvalCtx(surface, {
        catalogId: explicitCatalogId || compCatalogId || surface.catalogId,
        scope,
        caller: 'renderer',
        allowUserActivation: true,
        explicitCallCatalogId: hasExplicitCallCat,
        onBoundaryError: (reason) => {
          caughtBoundary = reason;
        },
      });
      let result;
      try {
        result = evaluateFunction(fnName, fc.args || {}, surface.dataModel, scope, evalCtx);
      } catch (err) {
        const errCode = (err instanceof A2UIError && err.code) ? err.code : ErrorCodes.EXECUTION_ERROR;
        this.emitError(surfaceId, errCode, `/components/${comp.id}/action/functionCall`, err && err.message ? err.message : String(err));
        return null;
      }
      if (caughtBoundary) {
        this.emitError(surfaceId, ErrorCodes.INVALID_FUNCTION_CALL, `/components/${comp.id}/action/functionCall`, caughtBoundary);
        return null;
      }
      if (result != null && typeof result.then === 'function') {
        return Promise.resolve(result).then((resolvedResult) => ({
          type: 'functionCall',
          functionName: fnName,
          result: resolvedResult,
          surfaceId,
          sourceComponentId: comp.id,
        }));
      }
      return {
        type: 'functionCall',
        functionName: fnName,
        result,
        surfaceId,
        sourceComponentId: comp.id,
      };
    }

    return this.createActionMessage(surfaceId, instanceId, customContext, actionOverride);
  }

  /**
   * Backward compatible invocation entry
   */
  createEventMessage(surfaceId, eventName, rawContext = {}, scope = null) {
    const surface = this.surfaces.get(surfaceId);
    const dataModel = surface ? surface.dataModel : {};
    const evalCtx = this._buildEvalCtx(surface, {
      surfaceId,
      scope,
      caller: 'renderer',
      allowUserActivation: false,
    });
    const context = resolveDeep(rawContext, dataModel, scope, 0, new WeakSet(), evalCtx);

    const action = {
      name: eventName,
      surfaceId,
      sourceComponentId: 'unknown',
      timestamp: new Date().toISOString(),
      context,
    };
    if (surface && surface.sendDataModel && surface.dataModel !== undefined) {
      // Deep copy isolated data model snapshot to prevent async mutations (CR-13)
      action.dataModel = JSON.parse(JSON.stringify(surface.dataModel));
    }

    return this.wrapOutbound('action', action);
  }

  /**
   * Write client input back to local DataModel
   */
  updateLocalValue(surfaceId, path, value) {
    return this.processMessage({
      version: 'v1.0',
      updateDataModel: {
        surfaceId,
        path,
        value,
      },
    });
  }

  /**
   * Client input change and trigger listener notification (CR-H1)
   * Supports options.silent to control whether full listener notification is triggered
   */
  handleInputChange(surfaceId, path, value, options = {}) {
    const res = this.updateLocalValue(surfaceId, path, value);
    if (res && !options.silent) {
      this.notify(surfaceId);
    }
    return res;
  }

  /**
   * Compute render tree differential patch set (targeted refresh, prevents cursor jump)
   */
  computeTreePatches(oldTree, newTree, rootPrefix = 'localRenderTree', options = {}) {
    return computeTreePatches(oldTree, newTree, rootPrefix, options);
  }

  /**
   * Execute and/or dispatch component Action through a single unified path
   */
  dispatchAction(surfaceId, instanceId, customContext = null) {
    const res = this.executeAction(surfaceId, instanceId, customContext);
    if (!res) return null;
    if (typeof res.then === 'function') {
      return res.then((resolved) => {
        if (!resolved || resolved.type === 'functionCall') return resolved;
        this.dispatchOutbound(resolved);
        return resolved;
      });
    }
    if (res.type === 'functionCall') {
      return res;
    }
    this.dispatchOutbound(res);
    return res;
  }

  /**
   * Clear all engine surface states (OPT-1)
   */
  clear() {
    this._rendererCallEpoch++;
    this.inFlightFunctionCalls.clear();
    this.executedFunctionCalls.clear();
    this._rejectPendingCalls(ErrorCodes.CANCELLED);
    const clearedIds = Array.from(this.surfaces.keys());
    this.surfaces.clear();
    for (const sId of clearedIds) {
      for (const listener of this.listeners) {
        try {
          listener(sId, null);
        } catch (e) {
          console.error('Listener notify error:', e);
        }
      }
      for (const invListener of this.invalidationListeners) {
        if (this.surfaces.has(sId)) break;
        try {
          invListener(sId, { deleted: true });
        } catch (e) {
          console.error('Invalidation listener error:', e);
        }
      }
    }
  }

  /**
   * Destroy engine instance and release all listeners and internal states
   */
  destroy() {
    this._isDestroyed = true;
    this._rejectPendingCalls(ErrorCodes.DISPOSED);
    this.outboundListener = null;
    this.inFlightFunctionCalls.clear();
    this.executedFunctionCalls.clear();
    this.surfaces.clear();
    this.listeners.clear();
    this.invalidationListeners.clear();
    this.outboundListeners.clear();
    this.errorListeners.clear();
    this.rendererFunctions.clear();
    this.customFunctions.clear();
    this.customComponents.clear();
    this.catalogs.clear();
    this._storage.clear();
  }
}

module.exports = {
  A2UIEngine,
  A2UIError,
  A2UI_VERSION,
  A2UI_MIME_TYPE,
  ErrorCodes,
  KNOWN_COMPONENTS,
  createRendererCapabilities,
  encodeUiKey,
  toPropertyPath,
  computeTreePatches,
};
