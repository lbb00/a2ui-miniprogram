/**
 * Shared Behavior for nested A2UI template hosts (a2ui-surface-layer, a2ui-node-slot).
 * Relays standard Basic Catalog template events up to the root <a2ui-surface>.
 */

/* global Behavior */
const { encodeUiKey } = require('./pointer');

function filterChoiceOptions(options, query) {
  if (!Array.isArray(options) || options.length === 0) return [];
  if (!query) return options;
  const q = String(query).trim().toLowerCase();
  if (!q) return options;
  return options.filter((opt) => {
    const label = (opt && opt.label !== undefined)
      ? String(opt.label)
      : (opt && opt.value !== undefined ? String(opt.value) : String(opt));
    const val = (opt && opt.value !== undefined) ? String(opt.value) : '';
    return label.toLowerCase().includes(q) || val.toLowerCase().includes(q);
  });
}

function findNodeById(root, id) {
  if (!root || !id) return null;
  if (Array.isArray(root)) {
    for (const item of root) {
      const found = findNodeById(item, id);
      if (found) return found;
    }
    return null;
  }
  if (root.id === id) return root;
  if (root.children && Array.isArray(root.children)) {
    for (const child of root.children) {
      const found = findNodeById(child, id);
      if (found) return found;
    }
  }
  if (root.triggerNode) {
    const found = findNodeById(root.triggerNode, id);
    if (found) return found;
  }
  if (root.contentNode) {
    const found = findNodeById(root.contentNode, id);
    if (found) return found;
  }
  return null;
}

function normalizeBooleanInput(value) {
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  if (typeof value === 'string') {
    const s = value.trim().toLowerCase();
    return !(s === 'false' || s === '0' || s === 'off' || s === 'no' || s === '');
  }
  return Boolean(value);
}

function extractOptionValue(opt) {
  if (typeof opt === 'object' && opt !== null) {
    return opt.value !== undefined ? opt.value : opt.label;
  }
  return opt;
}

function resolveOptionValue(options, rawValue) {
  const matchedOpt = options.find((opt) => String(extractOptionValue(opt)) === String(rawValue));
  return matchedOpt !== undefined ? extractOptionValue(matchedOpt) : rawValue;
}

function mergeChoiceMultiSelection(node, rawValues, uiState, fallbackUiKey) {
  const rawArray = Array.isArray(rawValues)
    ? rawValues
    : (rawValues != null && rawValues !== '' ? [rawValues] : []);

  if (!node || !Array.isArray(node.options)) {
    return rawArray;
  }

  const resolvedVisible = rawArray.map((strVal) => resolveOptionValue(node.options, strVal));
  if (!node.filterable || !uiState) {
    return resolvedVisible;
  }

  const key = fallbackUiKey || node.uiKey || String(node.id || 'def').replace(/[^a-zA-Z0-9_]/g, '_');
  const query = uiState[`${key}_filter`];
  if (!query || !String(query).trim()) {
    return resolvedVisible;
  }

  const visibleOptions = filterChoiceOptions(node.options, query);
  const visibleKeySet = new Set(visibleOptions.map((opt) => String(extractOptionValue(opt))));
  const prevValues = Array.isArray(node.value)
    ? node.value
    : (node.value !== undefined && node.value !== null && node.value !== '' ? [node.value] : []);

  const merged = [];
  const seen = new Set();
  for (const prev of prevValues) {
    const k = String(prev);
    if (!visibleKeySet.has(k) && !seen.has(k)) {
      seen.add(k);
      merged.push(prev);
    }
  }
  for (const val of resolvedVisible) {
    const k = String(val);
    if (!seen.has(k)) {
      seen.add(k);
      merged.push(val);
    }
  }
  return merged;
}

function computeDateTimeValue(node, part, newVal) {
  let datePart = node ? (node.dateValue || '') : '';
  let timePart = node ? (node.timeValue || '') : '';

  if (part === 'date') {
    datePart = newVal;
  } else if (part === 'time') {
    timePart = newVal;
  }

  const enableDate = node ? node.enableDate !== false : true;
  const enableTime = node ? Boolean(node.enableTime) : false;
  const minDate = node ? (node.boundMinDate !== undefined ? node.boundMinDate : (node.minDate || '')) : '';
  const maxDate = node ? (node.boundMaxDate !== undefined ? node.boundMaxDate : (node.maxDate || '')) : '';
  const minTime = node ? (node.boundMinTime !== undefined ? node.boundMinTime : (node.minTime || '')) : '';
  const maxTime = node ? (node.boundMaxTime !== undefined ? node.boundMaxTime : (node.maxTime || '')) : '';

  if (enableDate && enableTime) {
    const now = new Date();
    const localToday = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    let d = datePart || localToday;
    if (minDate && d < minDate) d = minDate;
    if (maxDate && d > maxDate) d = maxDate;
    let t = timePart || '00:00';
    if (minTime && (!minDate || d === minDate) && t < minTime) {
      t = minTime;
    }
    if (maxTime && (!maxDate || d === maxDate) && t > maxTime) {
      t = maxTime;
    }
    const s = (node && node.timeSec) ? node.timeSec : '00';
    if (node && node.isIso !== false) {
      const localDt = new Date(`${d}T${t.length === 5 ? t : t.slice(0, 5)}:${s}`);
      if (!isNaN(localDt.getTime())) {
        return localDt.toISOString();
      }
      return `${d}T${t}:${s}Z`;
    }
    return `${d}T${t}:${s}`;
  }
  if (enableTime) {
    let t = timePart;
    if (minTime && t && t < minTime) t = minTime;
    if (maxTime && t && t > maxTime) t = maxTime;
    return t;
  }
  let d = datePart;
  if (minDate && d && d < minDate) d = minDate;
  if (maxDate && d && d > maxDate) d = maxDate;
  return d;
}

const a2uiNodeEventsBehavior = (typeof Behavior === 'function')
  ? Behavior({
      methods: {
        findNodeById(root, id) {
          return findNodeById(root, id);
        },

        handleTap(e) {
          const componentId = e.currentTarget.dataset.id;
          this.triggerEvent('nodeTap', { componentId, surfaceId: this.data.surfaceId }, {
            bubbles: true,
            composed: true,
          });
        },

        handleInput(e) {
          const { id, path, kind, uikey } = e.currentTarget.dataset;
          let value = e.detail.value;
          const resolved = kind === 'choice-multi';
          if (kind === 'bool') {
            value = normalizeBooleanInput(value);
          } else if (kind === 'choice-multi') {
            const node = findNodeById(this.data.node, id);
            value = mergeChoiceMultiSelection(node, value, this.data && this.data.uiState, uikey);
          }
          this.triggerEvent('nodeInput', {
            componentId: id,
            path,
            value,
            kind,
            resolved,
            surfaceId: this.data.surfaceId,
          }, {
            bubbles: true,
            composed: true,
          });
        },

        handleInputFocus(e) {
          const { id } = e.currentTarget.dataset;
          this.triggerEvent('nodeFocus', { componentId: id, surfaceId: this.data.surfaceId }, {
            bubbles: true,
            composed: true,
          });
        },

        handleInputBlur(e) {
          const { id } = e.currentTarget.dataset;
          this.triggerEvent('nodeBlur', { componentId: id, surfaceId: this.data.surfaceId }, {
            bubbles: true,
            composed: true,
          });
        },

        handlePickerChange(e) {
          const { id, path, uikey } = e.currentTarget.dataset;
          const index = Number(e.detail.value);
          const node = findNodeById(this.data.node, id);
          let value = [index];
          let resolved = false;
          if (node && Array.isArray(node.options)) {
            const key = uikey || node.uiKey || encodeUiKey(id);
            const query = node.filterable && this.data.uiState ? this.data.uiState[`${key}_filter`] : '';
            const visibleOptions = node.filterable ? filterChoiceOptions(node.options, query) : node.options;
            const opt = visibleOptions[index];
            if (opt !== undefined) {
              const optVal = extractOptionValue(opt);
              value = [optVal];
              resolved = true;
            } else if (node.filterable) {
              return;
            }
          }
          this.triggerEvent('nodeInput', { componentId: id, path, value, resolved, surfaceId: this.data.surfaceId }, {
            bubbles: true,
            composed: true,
          });
        },

        onChoiceFilterInput(e) {
          const dataset = (e && e.currentTarget && e.currentTarget.dataset) || {};
          const value = (e && e.detail && e.detail.value !== undefined) ? String(e.detail.value) : '';
          this.triggerEvent('uiStateChange', {
            kind: 'choiceFilter',
            id: dataset.id,
            uikey: dataset.uikey,
            value,
            surfaceId: this.data.surfaceId,
          }, {
            bubbles: true,
            composed: true,
          });
        },

        onAudioToggle(e) {
          const dataset = (e && e.currentTarget && e.currentTarget.dataset) || {};
          this.triggerEvent('uiStateChange', {
            kind: 'audioToggle',
            id: dataset.id,
            url: dataset.url,
            uikey: dataset.uikey,
            surfaceId: this.data.surfaceId,
          }, {
            bubbles: true,
            composed: true,
          });
        },

        onChipSelect(e) {
          const { id, path, val } = e.currentTarget.dataset;
          const node = findNodeById(this.data.node, id);
          if (node && node.disabled) return;
          let matchedVal = val;
          if (node && Array.isArray(node.options)) {
            const found = node.options.find((opt) => {
              const optVal = (typeof opt === 'object' && opt !== null)
                ? (opt.value !== undefined ? opt.value : opt.label)
                : opt;
              return String(optVal) === String(val);
            });
            if (found !== undefined) {
              matchedVal = (typeof found === 'object' && found !== null)
                ? (found.value !== undefined ? found.value : found.label)
                : found;
            }
          }
          let targetVals = [matchedVal];
          if (node && node.mutuallyExclusive === false) {
            const curVals = Array.isArray(node.value)
              ? [...node.value]
              : (node.value !== undefined && node.value !== null && node.value !== '' ? [node.value] : []);
            const strVal = String(matchedVal);
            const idx = curVals.findIndex((v) => String(v) === strVal);
            if (idx >= 0) {
              curVals.splice(idx, 1);
            } else {
              curVals.push(matchedVal);
            }
            targetVals = curVals;
          }
          this.triggerEvent('nodeChipSelect', { componentId: id, path, value: targetVals, surfaceId: this.data.surfaceId }, {
            bubbles: true,
            composed: true,
          });
        },

        handleDateTimeChange(e) {
          const { id, path, part } = e.currentTarget.dataset;
          const newVal = e.detail.value;
          const node = findNodeById(this.data.node, id);
          const finalValue = computeDateTimeValue(node, part, newVal);

          this.triggerEvent('nodeInput', { componentId: id, path, value: finalValue, surfaceId: this.data.surfaceId }, {
            bubbles: true,
            composed: true,
          });
        },

        onTabTap(e) {
          const { id, idx, uikey } = e.currentTarget.dataset;
          this.triggerEvent('nodeTabTap', { id, idx: Number(idx), uikey, surfaceId: this.data.surfaceId }, {
            bubbles: true,
            composed: true,
          });
        },

        onModalOpen(e) {
          const { id, uikey } = e.currentTarget.dataset;
          this.triggerEvent('nodeModalOpen', { id, uikey, surfaceId: this.data.surfaceId }, {
            bubbles: true,
            composed: true,
          });
        },

        onModalClose(e) {
          const { id, uikey } = e.currentTarget.dataset;
          this.triggerEvent('nodeModalClose', { id, uikey, surfaceId: this.data.surfaceId }, {
            bubbles: true,
            composed: true,
          });
        },

        onCustomAction(e) {
          this.triggerEvent('action', e.detail, { bubbles: true, composed: true });
        },

        onCustomInput(e) {
          this.triggerEvent('inputChange', e.detail, { bubbles: true, composed: true });
        },

        onCustomUIStateChange(e) {
          this.triggerEvent('uiStateChange', e.detail, { bubbles: true, composed: true });
        },

        noop() {},
      },
    })
  : {};

module.exports = {
  a2uiNodeEventsBehavior,
  filterChoiceOptions,
  findNodeById,
  normalizeBooleanInput,
  mergeChoiceMultiSelection,
  computeDateTimeValue,
};
