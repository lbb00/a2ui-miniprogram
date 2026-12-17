const { a2uiCustomBehavior } = require('../../core/a2ui-custom-behavior');

function extractSelectedValues(node) {
  const rawSel = node.selectedValues !== undefined
    ? node.selectedValues
    : (node.value !== undefined && node.value !== null && node.value !== ''
        ? (Array.isArray(node.value) ? node.value : [node.value])
        : []);
  return (Array.isArray(rawSel) ? rawSel : [rawSel])
    .filter((v) => v !== undefined && v !== null && v !== '')
    .map(String);
}

const ICON_GLYPHS = {
  search: '🔍',
  close: '✕',
  check: '✓',
  'check-circle': '✅',
  plus: '+',
  add: '+',
  minus: '−',
  heart: '♥',
  favorite: '♥',
  star: '★',
  settings: '⚙',
  edit: '✎',
  delete: '🗑',
  trash: '🗑',
  share: '↗',
  info: 'ℹ',
  warning: '⚠',
  error: '⛔',
  danger: '⛔',
  success: '✓',
  clock: '🕒',
  time: '🕒',
  calendar: '📅',
  menu: '☰',
  more: '⋯',
  refresh: '↻',
  send: '➤',
  mic: '🎤',
  'chevron-down': '▾',
  'arrow-back': '←',
};

const SEMANTIC_COLORS = {
  'sys-color-primary': { bg: '#1777ee', fg: '#ffffff', softBg: '#eff6ff', softFg: '#1d4ed8', border: '#bfdbfe' },
  'sys-color-info': { bg: '#0284c7', fg: '#ffffff', softBg: '#eff6ff', softFg: '#0369a1', border: '#bae6fd' },
  'sys-color-success': { bg: '#16a34a', fg: '#ffffff', softBg: '#f0fdf4', softFg: '#15803d', border: '#bbf7d0' },
  'sys-color-warning': { bg: '#d97706', fg: '#ffffff', softBg: '#fffbeb', softFg: '#b45309', border: '#fde68a' },
  'sys-color-danger': { bg: '#dc2626', fg: '#ffffff', softBg: '#fef2f2', softFg: '#b91c1c', border: '#fecaca' },
  'sys-color-error': { bg: '#dc2626', fg: '#ffffff', softBg: '#fef2f2', softFg: '#b91c1c', border: '#fecaca' },
  'sys-color-surface': { bg: '#f1f5f9', fg: '#334155', softBg: '#f8fafc', softFg: '#334155', border: '#e2e8f0' },
};

function resolveIconGlyph(iconName, fallback = '') {
  if (!iconName || typeof iconName !== 'string') return fallback;
  const clean = iconName.replace(/^sys-icon-/, '').replace(/^custom:/, '').trim();
  const lower = clean.toLowerCase();
  if (ICON_GLYPHS[clean]) return ICON_GLYPHS[clean];
  if (ICON_GLYPHS[lower]) return ICON_GLYPHS[lower];
  return fallback || (clean.length <= 2 ? clean : '✦');
}

function resolveColorValue(token, fallback = '') {
  if (!token || typeof token !== 'string') return fallback;
  const trimmed = token.trim();
  if (SEMANTIC_COLORS[trimmed]) {
    return SEMANTIC_COLORS[trimmed].bg;
  }
  if (/^(#|rgb\(|rgba\(|hsl\(|var\()/.test(trimmed)) {
    return trimmed;
  }
  return fallback;
}

function resolveBannerPalette(containerColor, contentColor) {
  const token = typeof containerColor === 'string' ? containerColor.trim() : '';
  const preset = SEMANTIC_COLORS[token];
  if (preset) {
    const fg = resolveColorValue(contentColor, preset.softFg);
    return `background: ${preset.softBg}; color: ${fg}; border-color: ${preset.border};`;
  }
  const customBg = resolveColorValue(containerColor, '');
  const customFg = resolveColorValue(contentColor, '');
  const parts = [];
  if (customBg) parts.push(`background: ${customBg};`);
  if (customFg) parts.push(`color: ${customFg};`);
  return parts.join(' ');
}

function normalizeOptionList(options) {
  if (!Array.isArray(options)) return [];
  return options.map((opt) => {
    if (opt && typeof opt === 'object') {
      const label = opt.labelText !== undefined
        ? String(opt.labelText)
        : (opt.label !== undefined ? String(opt.label) : String(opt.value !== undefined ? opt.value : ''));
      const value = opt.value !== undefined ? String(opt.value) : label;
      return {
        label,
        value,
        iconGlyph: resolveIconGlyph(opt.icon, ''),
        hasClose: Boolean(opt.trailingIcon && String(opt.trailingIcon).includes('close')),
        selected: opt.selected,
        disabled: Boolean(opt.disabled),
        action: opt.action || null,
      };
    }
    const str = String(opt != null ? opt : '');
    return {
      label: str,
      value: str,
      iconGlyph: '',
      hasClose: false,
      selected: undefined,
      disabled: false,
      action: null,
    };
  });
}

Component({
  options: {
    virtualHost: true,
    styleIsolation: 'apply-shared',
  },

  behaviors: [a2uiCustomBehavior],

  observers: {
    'node, surfaceId'(newNode) {
      this._syncNodeState(newNode);
    },
    uiState(newUiState) {
      this._syncVisibilityFromUiState(newUiState);
    },
  },

  data: {
    badgeText: '',
    badgeStyle: '',
    progressPercent: 0,
    resolvedAccentColor: '#1777ee',
    bannerStyle: '',
    bannerIconGlyph: '',
    bannerActions: [],
    bannerDismissed: false,
    dialogOpen: false,
    localDialogOpen: false,
    dialogBodyChildren: [],
    dialogObjectActions: [],
    iconGlyph: '✦',
    normalizedOptions: [],
    selectedValues: [],
    selectorLabels: [],
    selectorIndex: 0,
    selectorDisplayLabel: 'Please select',
    switchChecked: false,
    searchQuery: '',
    dateValue: '',
    endDateValue: '',
    timeValue: '',
  },

  lifetimes: {
    attached() {
      if (this.data.node) {
        this._syncNodeState(this.data.node);
      }
    },
  },

  methods: {
    _resolveBannerDismissed(node, uiState, uiKey, identityChanged) {
      const dismissedKey = `${uiKey}_dismissed`;
      const hasSurfaceDismissed = Object.prototype.hasOwnProperty.call(uiState, dismissedKey);
      if (hasSurfaceDismissed) {
        this._sawSurfaceBannerUiState = true;
        return Boolean(uiState[dismissedKey]);
      }
      if (this._sawSurfaceBannerUiState || identityChanged) {
        this._sawSurfaceBannerUiState = false;
        return false;
      }
      return Boolean(this.data.bannerDismissed);
    },

    _resolveDialogOpen(node, uiState, uiKey, identityChanged, propOpenChanged) {
      const openKey = `${uiKey}_open`;
      const hasSurfaceOpen = Object.prototype.hasOwnProperty.call(uiState, openKey);
      if (propOpenChanged && node.open !== undefined) {
        return { isOpen: Boolean(node.open), syncLocal: true };
      }
      if (hasSurfaceOpen) {
        this._sawSurfaceDialogUiState = true;
        return { isOpen: Boolean(uiState[openKey]), syncLocal: true };
      }
      const clearedBySurface = this._sawSurfaceDialogUiState;
      if (clearedBySurface) {
        this._sawSurfaceDialogUiState = false;
        this._hasLocalDialogOverride = false;
      }
      const isOpen = this._hasLocalDialogOverride
        ? Boolean(this.data.localDialogOpen)
        : (node.open !== undefined ? Boolean(node.open) : false);
      return { isOpen, syncLocal: propOpenChanged || clearedBySurface };
    },

    _syncVisibilityFromUiState(rawUiState) {
      const node = this.data && this.data.node;
      if (!node || typeof node !== 'object') return;
      const comp = node.component;
      if (comp !== 'Banner' && comp !== 'Dialog') return;
      const uiState = rawUiState || {};
      const uiKey = typeof this._resolveUiKey === 'function'
        ? this._resolveUiKey()
        : (node.uiKey || String(node.id || 'def').replace(/[^a-zA-Z0-9_]/g, '_'));
      if (comp === 'Banner') {
        const bannerDismissed = this._resolveBannerDismissed(node, uiState, uiKey, false);
        if (bannerDismissed !== this.data.bannerDismissed) {
          this.setData({ bannerDismissed });
        }
      } else if (comp === 'Dialog') {
        const { isOpen, syncLocal } = this._resolveDialogOpen(node, uiState, uiKey, false, false);
        if (isOpen !== this.data.dialogOpen || (syncLocal && isOpen !== this.data.localDialogOpen)) {
          this.setData(syncLocal ? { dialogOpen: isOpen, localDialogOpen: isOpen } : { dialogOpen: isOpen });
        }
      }
    },

    _syncNodeState(node) {
      if (!node || typeof node !== 'object') return;
      const comp = node.component;
      const nodeIdentity = `${this.data.surfaceId || ''}::${node.id || ''}::${comp || ''}`;
      const identityChanged = this._lastInstanceIdentity !== nodeIdentity;
      if (identityChanged) {
        this._lastInstanceIdentity = nodeIdentity;
        this._lastExternalSearchQuery = undefined;
        this._lastPropOpen = undefined;
        this._hasLocalDialogOverride = false;
        this._sawSurfaceDialogUiState = false;
        this._sawSurfaceBannerUiState = false;
      }

      const resolvedAccentColor = resolveColorValue(
        node.selectionColor || node.indicatorColor || node.color,
        '#1777ee'
      );

      const uiKey = typeof this._resolveUiKey === 'function'
        ? this._resolveUiKey()
        : (node.uiKey || String(node.id || 'def').replace(/[^a-zA-Z0-9_]/g, '_'));
      const uiState = (this.data && this.data.uiState) || {};

      const nextState = {
        resolvedAccentColor,
      };
      if (identityChanged) {
        nextState.bannerDismissed = false;
        nextState.localDialogOpen = false;
        if (typeof this._invalidateComposition === 'function') {
          this._invalidateComposition();
        }
      }

      if (comp === 'Badge') {
        const variant = node.variant === 'default' || !node.variant ? 'large' : node.variant;
        const rawText = node.text !== undefined && node.text !== null ? String(node.text) : '';
        nextState.badgeText = variant === 'large' ? rawText.slice(0, 4) : rawText;
        nextState.iconGlyph = resolveIconGlyph(node.icon, '');
        const bg = resolveColorValue(node.containerColor, '');
        nextState.badgeStyle = bg ? `background: ${bg}; color: #ffffff;` : '';
      } else if (comp === 'ProgressIndicator') {
        const rawVal = Number(node.value);
        nextState.progressPercent = Number.isFinite(rawVal) ? Math.min(Math.max(rawVal, 0), 100) : 0;
      } else if (comp === 'Banner') {
        nextState.bannerStyle = resolveBannerPalette(node.containerColor, node.contentColor);
        const fallbackIcon = node.containerColor && String(node.containerColor).includes('warning')
          ? '⚠'
          : (node.containerColor && (String(node.containerColor).includes('danger') || String(node.containerColor).includes('error')) ? '⛔' : 'ℹ');
        nextState.bannerIconGlyph = node.icon ? resolveIconGlyph(node.icon, fallbackIcon) : '';
        nextState.bannerActions = Array.isArray(node.actions) ? node.actions : [];
        nextState.bannerDismissed = this._resolveBannerDismissed(node, uiState, uiKey, identityChanged);
      } else if (comp === 'Dialog') {
        const propOpenChanged = identityChanged || node.open !== this._lastPropOpen;
        if (propOpenChanged) {
          this._lastPropOpen = node.open;
          this._hasLocalDialogOverride = false;
        }
        const { isOpen, syncLocal } = this._resolveDialogOpen(node, uiState, uiKey, identityChanged, propOpenChanged);
        nextState.dialogOpen = isOpen;
        if (syncLocal) {
          nextState.localDialogOpen = isOpen;
        }
        const trigId = node.triggerNode ? node.triggerNode.id : null;
        const bodyChildren = [];
        const seenBodyIds = new Set();
        const pushDialogChild = (c) => {
          if (!c || c.id === trigId) return;
          if (c.id && seenBodyIds.has(c.id)) return;
          if (c.id) seenBodyIds.add(c.id);
          bodyChildren.push(c);
        };
        if (Array.isArray(node.children)) {
          for (const c of node.children) pushDialogChild(c);
        }
        if (node.contentNode) {
          pushDialogChild(node.contentNode);
        }
        nextState.dialogBodyChildren = bodyChildren;
        nextState.dialogObjectActions = Array.isArray(node.actions)
          ? node.actions.filter((a) => a && typeof a === 'object' && a.label !== undefined)
          : [];
        nextState.iconGlyph = resolveIconGlyph(node.icon, '');
      } else if (comp === 'IconButton') {
        nextState.iconGlyph = resolveIconGlyph(node.icon, '✦');
      } else if (comp === 'SegmentedButton') {
        const opts = normalizeOptionList(node.options);
        const selectedList = extractSelectedValues(node);
        const selectedSet = new Set(selectedList);
        nextState.selectedValues = Array.from(selectedSet);
        nextState.normalizedOptions = opts.map((o) => ({
          ...o,
          selected: selectedSet.has(o.value),
        }));
      } else if (comp === 'Chips') {
        const opts = normalizeOptionList(node.options);
        const curVal = node.value;
        const curSet = new Set(
          (Array.isArray(curVal) ? curVal : (curVal !== undefined && curVal !== null && curVal !== '' ? [curVal] : []))
            .map(String)
        );
        const hasBoundValue = node.value !== undefined || Boolean(node.boundPaths && node.boundPaths.value);
        nextState.normalizedOptions = opts.map((o) => ({
          ...o,
          selected: hasBoundValue ? curSet.has(o.value) : (o.selected !== undefined ? Boolean(o.selected) : false),
        }));
      } else if (comp === 'OptionSelector') {
        const opts = normalizeOptionList(node.options);
        const selectedList = extractSelectedValues(node);
        const selectedSet = new Set(selectedList);
        const normalized = opts.map((o) => ({
          ...o,
          selected: selectedSet.has(o.value),
        }));
        const foundIdx = normalized.findIndex((o) => o.selected);
        nextState.normalizedOptions = normalized;
        nextState.selectedValues = selectedList;
        nextState.selectorLabels = normalized.map((o) => o.label);
        nextState.selectorIndex = foundIdx >= 0 ? foundIdx : 0;
        nextState.selectorDisplayLabel = foundIdx >= 0
          ? normalized[foundIdx].label
          : (node.placeholder || 'Please select');
      } else if (comp === 'RadioButton') {
        const opts = normalizeOptionList(node.options);
        const curVal = node.value !== undefined && node.value !== null ? String(node.value) : '';
        nextState.normalizedOptions = opts.map((o) => ({
          ...o,
          checked: o.value === curVal,
        }));
      } else if (comp === 'Switch' || comp === 'Checkbox') {
        nextState.switchChecked = node.checked !== undefined ? Boolean(node.checked) : Boolean(node.value);
      } else if (comp === 'Search') {
        const incomingQuery = node.inputText !== undefined && node.inputText !== null
          ? String(node.inputText)
          : (node.value !== undefined && node.value !== null ? String(node.value) : '');
        const externalChanged = identityChanged
          || (this._lastExternalSearchQuery !== undefined && this._lastExternalSearchQuery !== incomingQuery);
        this._lastExternalSearchQuery = incomingQuery;
        if (externalChanged) {
          if (typeof this._invalidateComposition === 'function') {
            this._invalidateComposition();
          } else {
            this.data.isComposing = false;
            this._activeCompositionEpoch = null;
          }
          nextState.searchQuery = incomingQuery;
        } else if (!this.data.isComposing) {
          nextState.searchQuery = incomingQuery;
        }
        nextState.iconGlyph = resolveIconGlyph(node.leadingIcon, '🔍');
      } else if (comp === 'Datepicker') {
        nextState.dateValue = node.value ? String(node.value) : '';
        nextState.endDateValue = node.endDate ? String(node.endDate) : '';
      } else if (comp === 'Timepicker') {
        nextState.timeValue = node.value ? String(node.value) : '';
      }

      this.setData(nextState);
    },

    onSwitchChange(e) {
      const node = this.data.node;
      if (!node || node.disabled) return;
      const checked = Boolean(e && e.detail ? e.detail.value : false);
      this.setData({ switchChecked: checked });
      this.dispatchInput(checked);
      if (node.action) {
        this.dispatchAction({ checked });
      }
    },

    onCheckboxChange(e) {
      const node = this.data.node;
      if (!node || node.disabled) return;
      const rawVal = e && e.detail ? e.detail.value : [];
      const checked = Array.isArray(rawVal) ? rawVal.length > 0 : Boolean(rawVal);
      this.setData({ switchChecked: checked });
      this.dispatchInput(checked);
      if (node.action) {
        this.dispatchAction({ checked });
      }
    },

    onRadioChange(e) {
      const node = this.data.node;
      if (!node || node.disabled) return;
      const val = e && e.detail ? String(e.detail.value) : '';
      const updated = (this.data.normalizedOptions || []).map((opt) => ({
        ...opt,
        checked: opt.value === val,
      }));
      this.setData({ normalizedOptions: updated });
      this.dispatchInput(val);
      if (node.action) {
        this.dispatchAction({ value: val });
      }
    },

    onSegmentTap(e) {
      const node = this.data.node;
      if (!node || node.disabled) return;
      const clickedVal = String(e.currentTarget.dataset.value);
      let nextSelected;
      if (node.multiSelect) {
        const cur = new Set(this.data.selectedValues || []);
        if (cur.has(clickedVal)) {
          cur.delete(clickedVal);
        } else {
          cur.add(clickedVal);
        }
        nextSelected = Array.from(cur);
      } else {
        nextSelected = [clickedVal];
      }

      const selectedSet = new Set(nextSelected);
      const updated = (this.data.normalizedOptions || []).map((opt) => ({
        ...opt,
        selected: selectedSet.has(opt.value),
      }));

      this.setData({
        selectedValues: nextSelected,
        normalizedOptions: updated,
      });

      const writeValue = (Array.isArray(node.selectedValues) || node.multiSelect || node.value === undefined)
        ? nextSelected
        : clickedVal;
      this.dispatchInput(writeValue, 'selectedValues');
      if (node.action || !node.valuePath) {
        this.dispatchAction({ value: clickedVal, selectedValues: nextSelected });
      }
    },

    onChipTap(e) {
      const node = this.data.node;
      if (!node || node.disabled) return;
      const idx = Number(e.currentTarget.dataset.index);
      const opts = this.data.normalizedOptions || [];
      const target = opts[idx];
      if (!target || target.disabled) return;

      const isMulti = node.variant === 'filter-multiple';
      let updated;
      let nextSelectedState;
      if (isMulti) {
        nextSelectedState = !target.selected;
        updated = opts.map((opt, i) => (i === idx ? { ...opt, selected: nextSelectedState } : opt));
        const selectedVals = updated.filter((o) => o.selected).map((o) => o.value);
        this.setData({ normalizedOptions: updated });
        this.dispatchInput(selectedVals);
      } else {
        nextSelectedState = true;
        updated = opts.map((opt, i) => ({ ...opt, selected: i === idx }));
        this.setData({ normalizedOptions: updated });
        this.dispatchInput(target.value);
      }

      if (target.action) {
        this.triggerEvent(
          'action',
          {
            componentId: node.id,
            useComponentAction: true,
            actionOverride: target.action,
            action: target.action.event || target.action,
          },
          { bubbles: true, composed: true }
        );
      } else if (node.action || !node.valuePath) {
        this.dispatchAction({
          value: target.value,
          label: target.label,
          selected: nextSelectedState,
        });
      }
    },

    onDateChange(e) {
      const node = this.data.node;
      if (!node || node.disabled) return;
      const val = e && e.detail ? String(e.detail.value) : '';
      this.setData({ dateValue: val });
      this.dispatchInput(val, 'value');
      if (node.action) {
        this.dispatchAction({ value: val });
      }
    },

    onEndDateChange(e) {
      const node = this.data.node;
      if (!node || node.disabled) return;
      const val = e && e.detail ? String(e.detail.value) : '';
      this.setData({ endDateValue: val });
      if (node.endDatePath || (node.boundPaths && node.boundPaths.endDate)) {
        this.dispatchInput(val, node.endDatePath || 'endDate');
      }
      if (node.action) {
        this.dispatchAction({ value: this.data.dateValue, endDate: val });
      }
    },

    onTimeChange(e) {
      const node = this.data.node;
      if (!node || node.disabled) return;
      const val = e && e.detail ? String(e.detail.value) : '';
      this.setData({ timeValue: val });
      this.dispatchInput(val);
      if (node.action) {
        this.dispatchAction({ value: val });
      }
    },

    onOptionPickerChange(e) {
      const node = this.data.node;
      if (!node || node.disabled) return;
      const idx = Number(e && e.detail ? e.detail.value : 0);
      const opts = this.data.normalizedOptions || [];
      const opt = opts[idx];
      if (!opt) return;

      this.setData({
        selectorIndex: idx,
        selectorDisplayLabel: opt.label,
        selectedValues: [opt.value],
      });

      const writeVal = (Array.isArray(node.selectedValues) || node.value === undefined)
        ? [opt.value]
        : opt.value;
      this.dispatchInput(writeVal, 'selectedValues');
      if (node.action) {
        this.dispatchAction({ value: opt.value, selectedValues: [opt.value] });
      }
    },

    onOptionMultiChange(e) {
      const node = this.data.node;
      if (!node || node.disabled) return;
      const vals = Array.isArray(e && e.detail && e.detail.value) ? e.detail.value.map(String) : [];
      const valSet = new Set(vals);
      const updated = (this.data.normalizedOptions || []).map((opt) => ({
        ...opt,
        selected: valSet.has(opt.value),
      }));
      this.setData({
        selectedValues: vals,
        normalizedOptions: updated,
      });
      this.dispatchInput(vals, 'selectedValues');
      if (node.action) {
        this.dispatchAction({ selectedValues: vals });
      }
    },

    onSearchInput(e) {
      const node = this.data.node;
      if (!node || node.disabled || this.data.isComposing) return;
      const val = e && e.detail && e.detail.value !== undefined ? String(e.detail.value) : '';
      this._lastExternalSearchQuery = val;
      this.setData({ searchQuery: val });
      this.dispatchInput(val, 'inputText');
    },

    onSearchCompositionEnd(e) {
      const node = this.data.node;
      const isValid = Boolean(
        this.data.isComposing
        && this._activeCompositionEpoch != null
        && this._activeCompositionEpoch === this._compositionEpoch
      );
      this.data.isComposing = false;
      this._activeCompositionEpoch = null;
      if (!isValid || !node || node.disabled) return;
      const val = e && e.detail && e.detail.value !== undefined ? String(e.detail.value) : '';
      this._lastExternalSearchQuery = val;
      this.setData({ searchQuery: val });
      this.dispatchInput(val, 'inputText');
    },

    onSearchSubmit(e) {
      const node = this.data.node;
      if (!node || node.disabled) return;
      if (typeof this._invalidateComposition === 'function') {
        this._invalidateComposition();
      }
      const val = (e && e.detail && e.detail.value !== undefined)
        ? String(e.detail.value)
        : this.data.searchQuery;
      this._lastExternalSearchQuery = val;
      this.setData({ searchQuery: val });
      this.dispatchInput(val, 'inputText');
      this.dispatchAction({ query: val, inputText: val });
    },

    onSearchClear() {
      const node = this.data.node;
      if (!node || node.disabled) return;
      if (typeof this._invalidateComposition === 'function') {
        this._invalidateComposition();
      }
      this._lastExternalSearchQuery = '';
      this.setData({ searchQuery: '' });
      this.dispatchInput('', 'inputText');
      if (node.action) {
        this.dispatchAction({ query: '', inputText: '', cleared: true });
      }
    },

    onIconButtonTap() {
      const node = this.data.node;
      if (!node || node.disabled) return;
      if (node.selected !== undefined) {
        this.dispatchInput(!node.selected, 'selected');
      }
      const hasFnAction = Boolean(node.action && node.action.functionCall);
      this.dispatchAction(!hasFnAction && node.selected !== undefined ? { selected: !node.selected } : null);
    },

    onBannerActionTap(e) {
      const node = this.data.node;
      if (!node) return;
      const idx = Number(e.currentTarget.dataset.index);
      const item = (this.data.bannerActions || [])[idx];
      if (!item) return;
      const actionPayload = item.action
        ? (item.action.event || item.action)
        : { name: 'banner_action', context: { label: item.label, index: idx } };
      this.triggerEvent(
        'action',
        {
          componentId: node.id,
          ...(item.action ? { useComponentAction: true, actionOverride: item.action } : {}),
          action: actionPayload,
        },
        { bubbles: true, composed: true }
      );
    },

    onBannerClose() {
      const node = this.data.node;
      this.setData({ bannerDismissed: true });
      if (typeof this.emitUIStateChange === 'function') {
        this.emitUIStateChange(`${this._resolveUiKey()}_dismissed`, true);
      }
      if (node && node.action) {
        this.dispatchAction({ dismissed: true });
      }
    },

    _setDialogOpen(nextOpen) {
      const val = Boolean(nextOpen);
      this._hasLocalDialogOverride = true;
      this.setData({ dialogOpen: val, localDialogOpen: val });
      if (typeof this.emitUIStateChange === 'function') {
        this.emitUIStateChange(`${this._resolveUiKey()}_open`, val);
      }
      this.dispatchInput(val, 'open');
    },

    onDialogOpen() {
      this._setDialogOpen(true);
    },

    onDialogClose() {
      const node = this.data.node;
      this._setDialogOpen(false);
      if (node && node.action) {
        this.dispatchAction({ dismissed: true });
      }
    },

    onDialogConfirm() {
      const node = this.data.node;
      this._setDialogOpen(false);
      if (node) {
        this.dispatchAction({ confirmed: true });
      }
    },

    onDialogActionTap(e) {
      const node = this.data.node;
      if (!node) return;
      const idx = Number(e.currentTarget.dataset.index);
      const item = (this.data.dialogObjectActions || [])[idx];
      if (item) {
        const actionPayload = item.action
          ? (item.action.event || item.action)
          : { name: 'dialog_action', context: { label: item.label, index: idx } };
        this.triggerEvent(
          'action',
          {
            componentId: node.id,
            ...(item.action ? { useComponentAction: true, actionOverride: item.action } : {}),
            action: actionPayload,
          },
          { bubbles: true, composed: true }
        );
      }
      this._setDialogOpen(false);
    },

    noop() {},
  },
});
