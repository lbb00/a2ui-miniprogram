/**
 * A2UI Foundation Catalog v1.0-alpha Extension (Opt-in)
 *
 * Registers the official A2UI Foundation v1alpha catalog metadata,
 * 14 Foundation-only custom UI components, and 17 Foundation functions
 * without bloating the core 18 Basic Catalog templates.
 */

const {
  evaluateFunction,
  resolveValue,
  resolveDeep,
  getValueByPath,
  toBool,
} = require('../../core/data-model');
const {
  parsePointer,
  toPointer,
  getIn,
  setIn,
  resolveSegs,
  isDeepEqual,
} = require('../../core/pointer');

const FOUNDATION_CATALOG_ID = 'https://a2ui.org/specification/v1_0/catalogs/foundation/v1alpha/catalog.json';

const FOUNDATION_COMPONENTS = Object.freeze([
  'Column',
  'Row',
  'Icon',
  'Image',
  'Text',
  'Badge',
  'Banner',
  'Button',
  'ButtonGroup',
  'IconButton',
  'SegmentedButton',
  'Card',
  'Checkbox',
  'Chips',
  'Datepicker',
  'Timepicker',
  'Dialog',
  'Divider',
  'List',
  'OptionSelector',
  'ProgressIndicator',
  'RadioButton',
  'Search',
  'Slider',
  'Switch',
  'TextField',
]);

const FOUNDATION_CUSTOM_COMPONENTS = Object.freeze([
  'Badge',
  'ProgressIndicator',
  'Banner',
  'Dialog',
  'ButtonGroup',
  'IconButton',
  'SegmentedButton',
  'Chips',
  'Datepicker',
  'Timepicker',
  'OptionSelector',
  'RadioButton',
  'Search',
  'Switch',
]);

const FOUNDATION_FUNCTIONS = Object.freeze([
  'areComponentsValid',
  'dateIsBeforeOrEqual',
  'dateIsBefore',
  'dateEquals',
  'required',
  'regex',
  'length',
  'numeric',
  'email',
  'formatString',
  'formatNumber',
  'formatCurrency',
  'formatDate',
  'pluralize',
  'openUrl',
  'and',
  'or',
  'not',
  'setValue',
  'toggleValue',
  'adjustValue',
  'add',
  'subtract',
  'multiply',
  'divide',
  'round',
  'clamp',
  'aggregate',
  'equals',
  'compare',
  'select',
]);

const FOUNDATION_NEW_FUNCTIONS = Object.freeze([
  'add',
  'subtract',
  'multiply',
  'divide',
  'round',
  'clamp',
  'aggregate',
  'equals',
  'compare',
  'select',
  'dateEquals',
  'dateIsBefore',
  'dateIsBeforeOrEqual',
  'areComponentsValid',
  'setValue',
  'toggleValue',
  'adjustValue',
]);

const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function toFiniteNumber(val, fallback = NaN) {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean' || Array.isArray(val)) {
    return fallback;
  }
  const num = Number(val);
  return Number.isFinite(num) ? num : fallback;
}

function toAggNumeric(val) {
  if (typeof val === 'boolean') return val ? 1 : 0;
  return toFiniteNumber(val, NaN);
}

function extractField(item, fieldPath) {
  if (!fieldPath || typeof fieldPath !== 'string') return item;
  if (item == null || typeof item !== 'object') return undefined;

  if (fieldPath.includes('/')) {
    const segs = parsePointer(fieldPath);
    return getIn(item, segs);
  }
  if (fieldPath.includes('.')) {
    const segs = fieldPath.split('.').filter(Boolean);
    return getIn(item, segs);
  }
  if (FORBIDDEN_KEYS.has(fieldPath)) return undefined;
  return Object.prototype.hasOwnProperty.call(item, fieldPath) ? item[fieldPath] : undefined;
}

/**
 * Parse ISO 8601 date string (YYYY-MM-DD or full ISO timestamp) to UTC day timestamp.
 */
function parseIsoDateUtc(val) {
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return null;
    return Date.UTC(val.getUTCFullYear(), val.getUTCMonth(), val.getUTCDate());
  }
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed) return null;

  const ymdPrefixMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T|\s)/);
  if (ymdPrefixMatch) {
    const year = Number(ymdPrefixMatch[1]);
    const month = Number(ymdPrefixMatch[2]);
    const day = Number(ymdPrefixMatch[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const utcMs = Date.UTC(year, month - 1, day);
    const check = new Date(utcMs);
    if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
      return null;
    }
    if (ymdPrefixMatch[0].length === trimmed.length) {
      return utcMs;
    }
  }

  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) return null;
  const d = new Date(parsed);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function normalizeContext(ctxOrSurfaceId, engineArg, defaultOpts = {}) {
  if (ctxOrSurfaceId && typeof ctxOrSurfaceId === 'object') {
    const ctx = ctxOrSurfaceId;
    const engine = ctx.engine || defaultOpts.engine || null;
    const surfaceId = ctx.surfaceId !== undefined ? ctx.surfaceId : (defaultOpts.surfaceId || null);
    const surface = engine && surfaceId && engine.surfaces ? engine.surfaces.get(surfaceId) : null;
    const dataModel = ctx.dataModel !== undefined
      ? ctx.dataModel
      : (surface ? surface.dataModel : (defaultOpts.dataModel || {}));
    return {
      engine,
      surfaceId,
      surface,
      dataModel,
      scope: ctx.scope || null,
      userActivated: ctx.allowUserActivation !== undefined ? ctx.allowUserActivation : ctx.userActivated,
      argsResolved: Boolean(ctx.argsResolved),
      validationResults: ctx.validationResults || null,
      components: ctx.components || (surface ? surface.components : null),
      visitingChecks: ctx.visitingChecks || null,
      checkState: ctx.checkState || null,
    };
  }

  const engine = engineArg || defaultOpts.engine || null;
  const surfaceId = typeof ctxOrSurfaceId === 'string'
    ? ctxOrSurfaceId
    : (defaultOpts.surfaceId || null);
  const surface = engine && surfaceId && engine.surfaces ? engine.surfaces.get(surfaceId) : null;

  return {
    engine,
    surfaceId,
    surface,
    dataModel: surface ? surface.dataModel : (defaultOpts.dataModel || {}),
    scope: null,
    userActivated: undefined,
    argsResolved: false,
    validationResults: null,
    components: surface ? surface.components : null,
  };
}

function resolveArgValue(val, ctx) {
  if (val === undefined) return undefined;
  if (ctx.argsResolved) return val;
  return resolveDeep(val, ctx.dataModel, ctx.scope);
}

function mutateSurfacePath(ctx, rawPath, computeNextValue) {
  if (ctx.userActivated === false) {
    throw new Error('Foundation state mutation requires user activation');
  }
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    throw new Error('Invalid path: expected non-empty JSON Pointer string');
  }

  const segs = resolveSegs(rawPath.trim(), ctx.scope);
  if (segs.some((s) => FORBIDDEN_KEYS.has(s))) {
    throw new Error('SECURITY_ERROR: Forbidden property in path');
  }
  const pointerPath = toPointer(segs);
  const currentValue = getIn(ctx.dataModel, segs);
  const nextValue = computeNextValue(currentValue);

  if (ctx.engine && ctx.surfaceId) {
    if (typeof ctx.engine.updateLocalValue === 'function') {
      ctx.engine.updateLocalValue(ctx.surfaceId, pointerPath, nextValue);
      if (typeof ctx.engine.notify === 'function') {
        ctx.engine.notify(ctx.surfaceId);
      }
      return { success: true, path: pointerPath, value: nextValue };
    }
    if (ctx.surface) {
      ctx.surface.dataModel = setIn(ctx.surface.dataModel, segs, nextValue);
      if (typeof ctx.engine.notify === 'function') {
        ctx.engine.notify(ctx.surfaceId);
      }
      return { success: true, path: pointerPath, value: nextValue };
    }
  }

  if (ctx.dataModel && typeof ctx.dataModel === 'object') {
    setIn(ctx.dataModel, segs, nextValue);
  }
  return { success: true, path: pointerPath, value: nextValue };
}

/**
 * Create the 17 Foundation-specific function handlers.
 * Each handler accepts `(args, ctxOrSurfaceId, engine)`.
 */
function createFoundationFunctionHandlers(options = {}) {
  const defaultOpts = options && typeof options === 'object' ? options : {};

  return {
    add(args = {}, ctxOrSurfaceId = null, engineArg = null) {
      const ctx = normalizeContext(ctxOrSurfaceId, engineArg, defaultOpts);
      const a = toFiniteNumber(resolveArgValue(args.a, ctx), 0);
      const b = toFiniteNumber(resolveArgValue(args.b, ctx), 0);
      return a + b;
    },

    subtract(args = {}, ctxOrSurfaceId = null, engineArg = null) {
      const ctx = normalizeContext(ctxOrSurfaceId, engineArg, defaultOpts);
      const a = toFiniteNumber(resolveArgValue(args.a, ctx), 0);
      const b = toFiniteNumber(resolveArgValue(args.b, ctx), 0);
      return a - b;
    },

    multiply(args = {}, ctxOrSurfaceId = null, engineArg = null) {
      const ctx = normalizeContext(ctxOrSurfaceId, engineArg, defaultOpts);
      const a = toFiniteNumber(resolveArgValue(args.a, ctx), 0);
      const b = toFiniteNumber(resolveArgValue(args.b, ctx), 0);
      return a * b;
    },

    divide(args = {}, ctxOrSurfaceId = null, engineArg = null) {
      const ctx = normalizeContext(ctxOrSurfaceId, engineArg, defaultOpts);
      const a = toFiniteNumber(resolveArgValue(args.a, ctx), NaN);
      const b = toFiniteNumber(resolveArgValue(args.b, ctx), 0);
      if (!Number.isFinite(a) || b === 0) return 0;
      return a / b;
    },

    round(args = {}, ctxOrSurfaceId = null, engineArg = null) {
      const ctx = normalizeContext(ctxOrSurfaceId, engineArg, defaultOpts);
      const num = toFiniteNumber(resolveArgValue(args.value, ctx), NaN);
      if (!Number.isFinite(num)) return 0;
      const rawDec = args.decimals !== undefined
        ? toFiniteNumber(resolveArgValue(args.decimals, ctx), 0)
        : 0;
      const decimals = Math.min(Math.max(Math.floor(rawDec), 0), 20);
      if (decimals === 0) {
        return Math.round(num);
      }
      const shiftDecimalExponent = (val, exp) => {
        if (!Number.isFinite(val) || val === 0 || exp === 0) return val;
        const match = String(val).match(/^([+-]?)(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/);
        if (!match) return val * Math.pow(10, exp);
        const sign = match[1];
        const intPart = match[2];
        const fracPart = match[3] || '';
        const baseExp = match[4] ? Number(match[4]) : 0;
        return Number(`${sign}${intPart}${fracPart ? `.${fracPart}` : ''}e${baseExp + exp}`);
      };
      const shifted = shiftDecimalExponent(num, decimals);
      if (Number.isFinite(shifted)) {
        const unshifted = shiftDecimalExponent(Math.round(shifted), -decimals);
        if (Number.isFinite(unshifted)) return unshifted;
      }
      if (Math.abs(num) >= 1e21) return num;
      const factor = Math.pow(10, decimals);
      return Math.round(num * factor) / factor;
    },

    clamp(args = {}, ctxOrSurfaceId = null, engineArg = null) {
      const ctx = normalizeContext(ctxOrSurfaceId, engineArg, defaultOpts);
      let num = toFiniteNumber(resolveArgValue(args.value, ctx), 0);
      if (args.min !== undefined) {
        const min = toFiniteNumber(resolveArgValue(args.min, ctx), NaN);
        if (Number.isFinite(min) && num < min) num = min;
      }
      if (args.max !== undefined) {
        const max = toFiniteNumber(resolveArgValue(args.max, ctx), NaN);
        if (Number.isFinite(max) && num > max) num = max;
      }
      return num;
    },

    aggregate(args = {}, ctxOrSurfaceId = null, engineArg = null) {
      const ctx = normalizeContext(ctxOrSurfaceId, engineArg, defaultOpts);
      let items = args.items;
      if (ctx.argsResolved) {
        if (typeof items === 'string') {
          items = getValueByPath(ctx.dataModel, items, ctx.scope);
        }
      } else if (typeof items === 'string') {
        items = getValueByPath(ctx.dataModel, items, ctx.scope);
      } else {
        items = resolveValue(items, ctx.dataModel, ctx.scope);
      }
      if (!Array.isArray(items)) return 0;

      const op = resolveArgValue(args.op, ctx);
      const field = args.field !== undefined ? resolveArgValue(args.field, ctx) : undefined;
      const weightField = args.weightField !== undefined ? resolveArgValue(args.weightField, ctx) : undefined;

      if (op === 'count') {
        if (!field && !weightField) return items.length;
        let count = 0;
        for (const item of items) {
          const okField = field ? Boolean(extractField(item, field)) : true;
          const okWeight = weightField ? Boolean(extractField(item, weightField)) : true;
          if (okField && okWeight) count++;
        }
        return count;
      }

      const values = [];
      for (const item of items) {
        const baseRaw = field ? extractField(item, field) : item;
        const baseNum = toAggNumeric(baseRaw);
        if (!Number.isFinite(baseNum)) continue;

        if (weightField) {
          const wRaw = extractField(item, weightField);
          const wNum = toAggNumeric(wRaw);
          if (!Number.isFinite(wNum)) continue;
          values.push(baseNum * wNum);
        } else {
          values.push(baseNum);
        }
      }

      if (values.length === 0) return 0;

      if (op === 'sum') {
        let sum = 0;
        for (const v of values) sum += v;
        return sum;
      }
      if (op === 'avg') {
        let sum = 0;
        for (const v of values) sum += v;
        return sum / values.length;
      }
      if (op === 'min') {
        let min = values[0];
        for (let i = 1; i < values.length; i++) {
          if (values[i] < min) min = values[i];
        }
        return min;
      }
      if (op === 'max') {
        let max = values[0];
        for (let i = 1; i < values.length; i++) {
          if (values[i] > max) max = values[i];
        }
        return max;
      }
      return 0;
    },

    equals(args = {}, ctxOrSurfaceId = null, engineArg = null) {
      const ctx = normalizeContext(ctxOrSurfaceId, engineArg, defaultOpts);
      const a = resolveArgValue(args.a, ctx);
      const b = resolveArgValue(args.b, ctx);
      if (a === b) return true;
      if (a && typeof a === 'object' && b && typeof b === 'object') {
        return isDeepEqual(a, b, 10);
      }
      return false;
    },

    compare(args = {}, ctxOrSurfaceId = null, engineArg = null) {
      const ctx = normalizeContext(ctxOrSurfaceId, engineArg, defaultOpts);
      const a = toFiniteNumber(resolveArgValue(args.a, ctx), NaN);
      const b = toFiniteNumber(resolveArgValue(args.b, ctx), NaN);
      const op = resolveArgValue(args.op, ctx);
      if (!Number.isFinite(a) || !Number.isFinite(b)) {
        return false;
      }
      switch (op) {
        case 'lt': return a < b;
        case 'lte': return a <= b;
        case 'gt': return a > b;
        case 'gte': return a >= b;
        case 'eq': return a === b;
        case 'neq': return a !== b;
        default: return false;
      }
    },

    select(args = {}, ctxOrSurfaceId = null, engineArg = null) {
      const ctx = normalizeContext(ctxOrSurfaceId, engineArg, defaultOpts);
      const cond = toBool(resolveArgValue(args.condition, ctx));
      return cond ? resolveArgValue(args.then, ctx) : resolveArgValue(args.else, ctx);
    },

    dateEquals(args = {}, ctxOrSurfaceId = null, engineArg = null) {
      const ctx = normalizeContext(ctxOrSurfaceId, engineArg, defaultOpts);
      const ta = parseIsoDateUtc(resolveArgValue(args.a, ctx));
      const tb = parseIsoDateUtc(resolveArgValue(args.b, ctx));
      return ta !== null && tb !== null && ta === tb;
    },

    dateIsBefore(args = {}, ctxOrSurfaceId = null, engineArg = null) {
      const ctx = normalizeContext(ctxOrSurfaceId, engineArg, defaultOpts);
      const ta = parseIsoDateUtc(resolveArgValue(args.a, ctx));
      const tb = parseIsoDateUtc(resolveArgValue(args.b, ctx));
      return ta !== null && tb !== null && ta < tb;
    },

    dateIsBeforeOrEqual(args = {}, ctxOrSurfaceId = null, engineArg = null) {
      const ctx = normalizeContext(ctxOrSurfaceId, engineArg, defaultOpts);
      const ta = parseIsoDateUtc(resolveArgValue(args.a, ctx));
      const tb = parseIsoDateUtc(resolveArgValue(args.b, ctx));
      return ta !== null && tb !== null && ta <= tb;
    },

    areComponentsValid(args = {}, ctxOrSurfaceId = null, engineArg = null) {
      const ctx = normalizeContext(ctxOrSurfaceId, engineArg, defaultOpts);
      const ids = resolveArgValue(args.componentIds, ctx);
      if (!Array.isArray(ids)) return false;

      if (ctx.engine && ctx.surfaceId && typeof ctx.engine.areComponentsValid === 'function' && !ctx.validationResults) {
        return ctx.engine.areComponentsValid(ctx.surfaceId, ids, ctx.scope, ctx.checkState || ctx.visitingChecks);
      }

      for (const id of ids) {
        if (ctx.validationResults && Object.prototype.hasOwnProperty.call(ctx.validationResults, id)) {
          if (!toBool(ctx.validationResults[id])) return false;
          continue;
        }

        let comp = null;
        if (ctx.components instanceof Map) {
          comp = ctx.components.get(id) || null;
        } else if (ctx.components && typeof ctx.components === 'object') {
          comp = Object.prototype.hasOwnProperty.call(ctx.components, id) ? ctx.components[id] : null;
        }

        if (!comp) continue;
        const rawChecks = comp['@checks'] !== undefined ? comp['@checks'] : comp.checks;
        if (Array.isArray(rawChecks) && rawChecks.length > 0) {
          const evalCtx = ctx.engine && typeof ctx.engine._buildEvalCtx === 'function'
            ? ctx.engine._buildEvalCtx(ctx.surface, { scope: ctx.scope })
            : null;
          const resolvedChecks = resolveDeep(rawChecks, ctx.dataModel, ctx.scope, 0, new WeakSet(), evalCtx);
          const hasFailure = resolvedChecks.some((check) => !toBool(check && check.condition));
          if (hasFailure) return false;
        }
      }

      return true;
    },

    setValue(args = {}, ctxOrSurfaceId = null, engineArg = null) {
      const ctx = normalizeContext(ctxOrSurfaceId, engineArg, defaultOpts);
      const nextVal = resolveArgValue(args.value, ctx);
      return mutateSurfacePath(ctx, args.path, () => nextVal);
    },

    toggleValue(args = {}, ctxOrSurfaceId = null, engineArg = null) {
      const ctx = normalizeContext(ctxOrSurfaceId, engineArg, defaultOpts);
      return mutateSurfacePath(ctx, args.path, (current) => !toBool(current));
    },

    adjustValue(args = {}, ctxOrSurfaceId = null, engineArg = null) {
      const ctx = normalizeContext(ctxOrSurfaceId, engineArg, defaultOpts);
      const delta = toFiniteNumber(resolveArgValue(args.delta, ctx), 0);
      const hasMin = args.min !== undefined;
      const hasMax = args.max !== undefined;
      const min = hasMin ? toFiniteNumber(resolveArgValue(args.min, ctx), NaN) : NaN;
      const max = hasMax ? toFiniteNumber(resolveArgValue(args.max, ctx), NaN) : NaN;

      return mutateSurfacePath(ctx, args.path, (current) => {
        const base = toFiniteNumber(current, 0);
        let next = base + delta;
        if (hasMin && Number.isFinite(min) && next < min) next = min;
        if (hasMax && Number.isFinite(max) && next > max) next = max;
        return next;
      });
    },
  };
}

const defaultHandlers = createFoundationFunctionHandlers();

/**
 * Evaluate any Foundation Catalog function (17 new + 14 Basic Catalog functions).
 */
function evaluateFoundationFunction(funcName, args = {}, ctxOrSurfaceId = null, engineArg = null) {
  const normalizedName = typeof funcName === 'string' && funcName.startsWith('@')
    ? funcName.slice(1)
    : funcName;
  if (Object.prototype.hasOwnProperty.call(defaultHandlers, normalizedName)) {
    return defaultHandlers[normalizedName](args, ctxOrSurfaceId, engineArg);
  }
  const ctx = normalizeContext(ctxOrSurfaceId, engineArg);
  return evaluateFunction(normalizedName, args, ctx.dataModel, ctx.scope);
}

const FOUNDATION_USER_ACTIVATION_FUNCTIONS = new Set(['setValue', 'toggleValue', 'adjustValue']);

/**
 * Opt-in registration helper for Foundation Catalog v1.0-alpha on an A2UIEngine instance.
 */
function registerFoundationCatalog(engine, options = {}) {
  if (!engine || typeof engine !== 'object') {
    throw new TypeError('A2UIEngine instance is required to register Foundation Catalog');
  }

  const handlers = createFoundationFunctionHandlers(Object.assign({}, options, { engine }));
  const pureHandlers = {};
  for (const fnName of FOUNDATION_NEW_FUNCTIONS) {
    if (!FOUNDATION_USER_ACTIVATION_FUNCTIONS.has(fnName)) {
      pureHandlers[fnName] = handlers[fnName];
    }
  }

  const functionDefs = FOUNDATION_NEW_FUNCTIONS.map((name) => {
    if (FOUNDATION_USER_ACTIVATION_FUNCTIONS.has(name)) {
      return { name, allowedCallers: ['renderer'], requiresUserActivation: true };
    }
    return { name, allowedCallers: ['agent', 'renderer'], requiresUserActivation: false };
  });

  const catalogDef = {
    catalogId: FOUNDATION_CATALOG_ID,
    components: Array.from(FOUNDATION_COMPONENTS),
    functions: functionDefs,
    functionHandlers: pureHandlers,
    propagateToAllSurfaces: true,
    allowedCallers: ['agent', 'renderer'],
  };

  if (typeof engine.addCatalog === 'function') {
    engine.addCatalog(FOUNDATION_CATALOG_ID, catalogDef);
  } else if (typeof engine.registerCatalog === 'function') {
    engine.registerCatalog(FOUNDATION_CATALOG_ID, catalogDef);
  }

  if (typeof engine.registerComponent === 'function') {
    for (const compName of FOUNDATION_CUSTOM_COMPONENTS) {
      engine.registerComponent(compName);
    }
  }

  // Fallback for lightweight mock engines without catalog-scoped function lookup
  if (typeof engine.addCatalog !== 'function' && typeof engine.registerFunction === 'function') {
    for (const fnName of FOUNDATION_NEW_FUNCTIONS) {
      engine.registerFunction(fnName, handlers[fnName]);
    }
  }

  return {
    catalogId: FOUNDATION_CATALOG_ID,
    components: FOUNDATION_COMPONENTS,
    customComponents: FOUNDATION_CUSTOM_COMPONENTS,
    functions: FOUNDATION_FUNCTIONS,
    handlers,
  };
}

module.exports = {
  FOUNDATION_CATALOG_ID,
  FOUNDATION_COMPONENTS,
  FOUNDATION_CUSTOM_COMPONENTS,
  FOUNDATION_FUNCTIONS,
  FOUNDATION_NEW_FUNCTIONS,
  createFoundationFunctionHandlers,
  evaluateFoundationFunction,
  registerFoundationCatalog,
};
