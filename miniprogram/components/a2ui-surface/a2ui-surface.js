const { A2UIEngine } = require('../../core/engine');
const { encodeUiKey, escapeUiStateSuffix } = require('../../core/pointer');
const {
  filterChoiceOptions,
  findNodeById,
  normalizeBooleanInput,
  mergeChoiceMultiSelection,
  computeDateTimeValue,
} = require('../../core/a2ui-node-events-behavior');

function isSameMessage(m1, m2) {
  if (m1 === m2) return true;
  if (!m1 || !m2) return false;
  if (m1.id && m2.id) return m1.id === m2.id;
  try {
    return JSON.stringify(m1) === JSON.stringify(m2);
  } catch (_) {
    return false;
  }
}

function getNodeUiKey(node) {
  if (!node || typeof node !== 'object') return 'def';
  return node.uiKey || encodeUiKey(node.id);
}

function collectOverlayOpenProps(rootNode, out = new Map()) {
  if (!rootNode || typeof rootNode !== 'object') return out;
  if (rootNode.component === 'Modal' || rootNode.component === 'Dialog') {
    out.set(getNodeUiKey(rootNode), rootNode.open);
  }
  if (Array.isArray(rootNode.children)) {
    for (const child of rootNode.children) {
      collectOverlayOpenProps(child, out);
    }
  }
  if (rootNode.triggerNode) collectOverlayOpenProps(rootNode.triggerNode, out);
  if (rootNode.contentNode) collectOverlayOpenProps(rootNode.contentNode, out);
  return out;
}

function syncOverlayUiStateFromTrees(instance, oldTree, newTree, updates) {
  const uiState = (instance && instance.data && instance.data.uiState) || null;
  if (!uiState || !newTree) return uiState;
  let hasTrackedOverlay = false;
  for (const k in uiState) {
    if (Object.prototype.hasOwnProperty.call(uiState, k) && k.endsWith('_open')) {
      hasTrackedOverlay = true;
      break;
    }
  }
  if (!hasTrackedOverlay) return uiState;
  const newOverlays = collectOverlayOpenProps(newTree);
  if (newOverlays.size === 0) return uiState;
  const oldOverlays = collectOverlayOpenProps(oldTree);
  let nextUiState = uiState;
  for (const [key, newOpen] of newOverlays.entries()) {
    const openKey = `${key}_open`;
    if (!Object.prototype.hasOwnProperty.call(uiState, openKey)) continue;
    const oldOpen = oldOverlays.get(key);
    if (newOpen !== undefined && newOpen !== oldOpen) {
      const nextVal = Boolean(newOpen);
      updates[`uiState.${openKey}`] = nextVal;
      if (nextUiState === uiState) {
        nextUiState = Object.assign({}, uiState);
      }
      nextUiState[openKey] = nextVal;
    }
  }
  return nextUiState;
}

function collectAudioPlayerUrls(rootNode, uiState = null, out = new Map()) {
  if (!rootNode || typeof rootNode !== 'object' || rootNode.visible === false) return out;
  const key = getNodeUiKey(rootNode);

  if (uiState && uiState[`${key}_hidden`]) {
    return out;
  }
  if (rootNode.component === 'Banner' && uiState && uiState[`${key}_dismissed`]) {
    return out;
  }

  if (rootNode.component === 'AudioPlayer') {
    out.set(key, rootNode.url || '');
  }

  if (rootNode.component === 'Modal' || rootNode.component === 'Dialog') {
    const triggerNode = rootNode.triggerNode
      || (rootNode.component === 'Modal' && !rootNode.contentNode && Array.isArray(rootNode.children) ? rootNode.children[0] : null);
    if (triggerNode) {
      collectAudioPlayerUrls(triggerNode, uiState, out);
    }
    const openKey = `${key}_open`;
    const hasUiOpen = uiState && Object.prototype.hasOwnProperty.call(uiState, openKey);
    const isOpen = hasUiOpen ? Boolean(uiState[openKey]) : Boolean(rootNode.open);
    if (isOpen) {
      if (rootNode.contentNode) {
        collectAudioPlayerUrls(rootNode.contentNode, uiState, out);
      }
      if (Array.isArray(rootNode.children)) {
        for (const child of rootNode.children) {
          if (triggerNode && child === triggerNode) continue;
          if (rootNode.contentNode && child === rootNode.contentNode) continue;
          collectAudioPlayerUrls(child, uiState, out);
        }
      }
    }
    return out;
  }

  if (rootNode.component === 'Tabs' && Array.isArray(rootNode.children)) {
    const rawIdx = uiState && uiState[key] !== undefined && uiState[key] !== null
      ? Number(uiState[key])
      : (rootNode.activeTab || 0);
    const activeTab = rootNode.children[rawIdx];
    if (activeTab) {
      collectAudioPlayerUrls(activeTab, uiState, out);
    }
    return out;
  }

  if (Array.isArray(rootNode.children)) {
    for (const child of rootNode.children) {
      collectAudioPlayerUrls(child, uiState, out);
    }
  }
  if (rootNode.triggerNode) collectAudioPlayerUrls(rootNode.triggerNode, uiState, out);
  if (rootNode.contentNode) collectAudioPlayerUrls(rootNode.contentNode, uiState, out);
  return out;
}

function bumpSessionEpoch(instance) {
  if (!instance) return 0;
  instance._sessionEpoch = (instance._sessionEpoch || 0) + 1;
  instance._renderGen = (instance._renderGen || 0) + 1;
  return instance._sessionEpoch;
}

function cancelPendingFrameRender(instance) {
  if (!instance) return;
  instance._pendingRenderTask = null;
  instance._isFrameRenderScheduled = false;
  instance._frameTickId = (instance._frameTickId || 0) + 1;
}

function stopAndDestroyAudioEntry(instance, key, entry, uiResetMap) {
  if (!entry) return;
  entry.active = false;
  const ctx = entry.ctx ? entry.ctx : entry;
  if (ctx) {
    try {
      if (typeof ctx.stop === 'function') ctx.stop();
    } catch (_) {}
    try {
      if (typeof ctx.destroy === 'function') ctx.destroy();
    } catch (_) {}
  }
  if (instance && instance._audioContexts) {
    instance._audioContexts.delete(key);
  }
  const stateKey = entry.stateKey || `${key}_playing`;
  if (uiResetMap && instance && instance.data && instance.data.uiState && instance.data.uiState[stateKey]) {
    uiResetMap[`uiState.${stateKey}`] = false;
  }
}

function destroyAudioContexts(instance, uiResetMap = null) {
  if (!instance || !instance._audioContexts) return;
  for (const [key, entry] of Array.from(instance._audioContexts.entries())) {
    stopAndDestroyAudioEntry(instance, key, entry, uiResetMap);
  }
  instance._audioContexts.clear();
}

function reconcileAudioContexts(instance, newTree, uiResetMap = null, uiStateOverride = null) {
  if (!instance || !instance._audioContexts || instance._audioContexts.size === 0) return;
  const effectiveUiState = uiStateOverride || (instance.data && instance.data.uiState) || null;
  const activeAudioUrls = collectAudioPlayerUrls(newTree, effectiveUiState);
  for (const [key, entry] of Array.from(instance._audioContexts.entries())) {
    if (!activeAudioUrls.has(key) || activeAudioUrls.get(key) !== (entry.url || '')) {
      stopAndDestroyAudioEntry(instance, key, entry, uiResetMap);
    }
  }
}

Component({
  options: {
    multipleSlots: true,
    styleIsolation: 'shared',
  },

  properties: {
    surfaceId: {
      type: String,
      value: '',
      observer(newVal, oldVal) {
        if (newVal !== oldVal) {
          bumpSessionEpoch(this);
          cancelPendingFrameRender(this);
          destroyAudioContexts(this);
          this.setData({ uiState: {} });
          if (this.internalEngine) {
            this._detachEngine();
            this.internalEngine.destroy();
            this.internalEngine = null;
            this.processedMsgCount = 0;
            this.firstMsgSnapshot = null;
          }
          if (this.data.messages && this.data.messages.length > 0) {
            this._processMessages(this.data.messages);
          } else if (this.engine) {
            this._applyLiveTree(this.engine, newVal, this._sessionEpoch || 0, this._renderGen || 0);
          }
        }
      },
    },
    // Directly pass in compiled and resolved component render tree (O3: patch update optimization)
    renderTree: {
      type: Object,
      value: null,
      observer(newVal) {
        this._renderGen = (this._renderGen || 0) + 1;
        cancelPendingFrameRender(this);
        const oldTree = this.data.localRenderTree;
        this._applyTreeUpdate(oldTree, newVal, this.data.surfaceId);
      },
    },
    // Empty state / transition prompt
    emptyHint: {
      type: String,
      value: '',
    },
    // Dark mode toggle (aligned with A2UI .a2ui-dark spec)
    darkMode: {
      type: Boolean,
      value: false,
    },
    // Conversation identifier (CR-L3 / CR-5: reset session view on change, preserve external engine)
    conversationId: {
      type: String,
      value: '',
      observer(newVal, oldVal) {
        if (newVal !== oldVal) {
          if (typeof this.resetSession === 'function') {
            this.resetSession();
          } else if (typeof this.clear === 'function') {
            this.clear(true);
          }
        }
      },
    },
    sessionId: {
      type: String,
      value: '',
      observer(newVal, oldVal) {
        if (newVal !== oldVal) {
          if (typeof this.resetSession === 'function') {
            this.resetSession();
          } else if (typeof this.clear === 'function') {
            this.clear(true);
          }
        }
      },
    },
    // Supports stream-driven messages input (incremental handling, CR-M5 / CR-9 / CR-L3)
    messages: {
      type: Array,
      value: [],
      observer(newVal, oldVal) {
        if (oldVal && newVal !== oldVal) {
          // Compare first message content or ID to prevent flicker from object cloning (CR-L3 / CR-7)
          const isShrunk = Array.isArray(oldVal) && Array.isArray(newVal) && newVal.length < (this.processedMsgCount || oldVal.length);
          const isFirstChanged = Array.isArray(oldVal) && Array.isArray(newVal) && oldVal.length > 0 && newVal.length > 0 && !isSameMessage(newVal[0], oldVal[0]);
          if (isShrunk || isFirstChanged) {
            this.clear();
          }
        }
        this._processMessages(newVal);
      },
    },
  },

  data: {
    localRenderTree: null,
    uiState: {},
    surfaceThemeStyle: '',
  },

  lifetimes: {
    attached() {
      this._isUnmounted = false;
      if (this.data.renderTree) {
        this.setData({ localRenderTree: this.data.renderTree }, () => {
          this.triggerEvent('rendered', { surfaceId: this.data.surfaceId });
        });
      } else if (this.data.messages && this.data.messages.length > 0 && !this.data.localRenderTree) {
        this._processMessages(this.data.messages);
      }
    },
    detached() {
      this._isUnmounted = true;
      bumpSessionEpoch(this);
      cancelPendingFrameRender(this);
      this._currentActiveInputId = null;
      this._lastUserInputValue = undefined;
      destroyAudioContexts(this);
      if (this._engineUnsubs) {
        this._engineUnsubs.forEach((unsub) => {
          try { unsub(); } catch (_) {}
        });
        this._engineUnsubs = [];
      }
      if (this.internalEngine) {
        try {
          this.internalEngine.destroy();
        } catch (_) {}
        this.internalEngine = null;
      }
      this.engine = null;
    },
  },

  methods: {
    _bumpSessionEpoch() {
      return bumpSessionEpoch(this);
    },

    _cancelPendingFrameRender() {
      cancelPendingFrameRender(this);
    },

    _detachEngine() {
      this._engineGen = (this._engineGen || 0) + 1;
      if (this._engineUnsubs) {
        this._engineUnsubs.forEach((unsub) => {
          try { unsub(); } catch (_) {}
        });
        this._engineUnsubs = [];
      }
      this._hasOutboundSubscription = false;
    },

    _attachEngine(engineInstance) {
      this._detachEngine();
      bumpSessionEpoch(this);
      cancelPendingFrameRender(this);
      if (!engineInstance) return;

      const attachedEngineGen = (this._engineGen = (this._engineGen || 0) + 1);
      const unsubs = [];
      if (typeof engineInstance.addOutboundListener === 'function') {
        this._hasOutboundSubscription = true;
        const unsubOut = engineInstance.addOutboundListener((outboundMsg) => {
          if (this._isUnmounted || attachedEngineGen !== (this._engineGen || 0)) return;
          this.triggerEvent('outbound', outboundMsg);
          this.triggerEvent('a2uiEvent', outboundMsg);
        });
        if (typeof unsubOut === 'function') unsubs.push(unsubOut);
      }
      if (typeof engineInstance.addErrorListener === 'function') {
        const unsubErr = engineInstance.addErrorListener((errorMsg) => {
          if (this._isUnmounted || attachedEngineGen !== (this._engineGen || 0)) return;
          this.triggerEvent('error', errorMsg);
        });
        if (typeof unsubErr === 'function') unsubs.push(unsubErr);
      }
      if (typeof engineInstance.subscribeInvalidation === 'function') {
        const unsubInv = engineInstance.subscribeInvalidation((sId) => {
          if (this._isUnmounted || attachedEngineGen !== (this._engineGen || 0)) return;
          if ((sId === this.data.surfaceId || !this.data.surfaceId) && !this._isHandlingInput) {
            this._scheduleSurfaceRefresh(sId || this.data.surfaceId, engineInstance, this._sessionEpoch || 0);
          }
        });
        if (typeof unsubInv === 'function') unsubs.push(unsubInv);
      } else if (typeof engineInstance.subscribe === 'function') {
        const unsubTree = engineInstance.subscribe((sId, _newTree) => {
          if (this._isUnmounted || attachedEngineGen !== (this._engineGen || 0)) return;
          if ((sId === this.data.surfaceId || !this.data.surfaceId) && !this._isHandlingInput) {
            this._scheduleSurfaceRefresh(sId || this.data.surfaceId, engineInstance, this._sessionEpoch || 0);
          }
        });
        if (typeof unsubTree === 'function') unsubs.push(unsubTree);
      }
      this._engineUnsubs = unsubs;
    },

    _applyLiveTree(expectedEngine, sid, expectedEpoch, expectedGen, applyOptions = {}) {
      if (this._isUnmounted || !expectedEngine || !sid) return;
      const surfaceObj = expectedEngine.surfaces && expectedEngine.surfaces.get(sid);
      const startVersion = surfaceObj ? (surfaceObj.mutationVersion || 0) : null;
      let liveTree = null;
      try {
        liveTree = expectedEngine.getRenderTree(sid);
      } catch (err) {
        const isCurrent = !this._isUnmounted
          && expectedEpoch === (this._sessionEpoch || 0)
          && expectedGen === (this._renderGen || 0)
          && (this.engine || this.internalEngine) === expectedEngine;
        if (isCurrent) {
          if (typeof expectedEngine._reportRenderError === 'function') {
            expectedEngine._reportRenderError(sid, err, startVersion);
          } else if (typeof expectedEngine.emitError === 'function') {
            expectedEngine.emitError(sid, 'EXECUTION_ERROR', '/', err && err.message ? err.message : String(err));
          }
        }
        return;
      }
      if (
        this._isUnmounted ||
        this._isHandlingInput ||
        expectedEpoch !== (this._sessionEpoch || 0) ||
        expectedGen !== (this._renderGen || 0) ||
        (this.engine || this.internalEngine) !== expectedEngine
      ) {
        return;
      }
      const prevTree = applyOptions.resetOldTree ? null : this.data.localRenderTree;
      if (applyOptions.skipIfNull && !liveTree) return;
      this._applyTreeUpdate(prevTree, liveTree, sid, applyOptions.updateOptions || {});
    },

    _scheduleSurfaceRefresh(targetSurfaceId, expectedEngine, expectedEpoch) {
      const scheduledGen = (this._renderGen = (this._renderGen || 0) + 1);
      this._scheduleFrameRender(() => {
        if (this._isUnmounted || this._isHandlingInput) return;
        if (expectedEpoch !== (this._sessionEpoch || 0)) return;
        if (scheduledGen !== (this._renderGen || 0)) return;
        const currentEngine = this.engine || this.internalEngine;
        if (!currentEngine || currentEngine !== expectedEngine) return;
        const sid = this.data.surfaceId || targetSurfaceId;
        if (!sid) return;
        this._applyLiveTree(expectedEngine, sid, expectedEpoch, scheduledGen);
      });
    },

    _initInternalEngine() {
      this.internalEngine = new A2UIEngine();
      this._attachEngine(this.internalEngine);
      this.processedMsgCount = 0;
      this.firstMsgSnapshot = null;
    },

    _scheduleFrameRender(task) {
      if (this._isUnmounted) return;
      const scheduledEpoch = (this._sessionEpoch || 0);
      this._pendingRenderTask = { fn: task, epoch: scheduledEpoch };
      if (this._isFrameRenderScheduled) {
        return;
      }
      this._isFrameRenderScheduled = true;
      const tickId = (this._frameTickId = (this._frameTickId || 0) + 1);
      const nextTick = (typeof wx !== 'undefined' && typeof wx.nextTick === 'function')
        ? wx.nextTick
        : (fn) => setTimeout(fn, 16);

      nextTick(() => {
        if (this._frameTickId !== tickId) {
          return;
        }
        this._isFrameRenderScheduled = false;
        const pending = this._pendingRenderTask;
        this._pendingRenderTask = null;
        if (this._isUnmounted || !pending || pending.epoch !== (this._sessionEpoch || 0)) {
          return;
        }
        if (typeof pending.fn === 'function') {
          try {
            pending.fn();
          } catch (err) {
            console.error('[A2UI] Frame render task execution failed:', err);
          }
        }
      });
    },

    _applyTreeUpdate(oldTree, newTree, surfaceId, updateOptions = {}) {
      if (this._isUnmounted) return;
      const engine = this.engine || this.internalEngine;
      const targetSurfaceId = surfaceId || this.data.surfaceId;

      // Extract official createSurface.theme.primaryColor dynamic theme color (aligned with official Lit willUpdate)
      let surfaceThemeStyle = '';
      const theme = (newTree && newTree.theme) || (engine && engine.surfaces && targetSurfaceId && engine.surfaces.get(targetSurfaceId)?.theme);
      if (theme && theme.primaryColor) {
        const pc = theme.primaryColor;
        surfaceThemeStyle = `--a2ui-color-primary: ${pc}; --a2ui-primary-color: ${pc}; --a2ui-border-focus: ${pc}; --a2ui-text-link: ${pc};`;
      }

      if (!newTree) {
        const resetData = { localRenderTree: null };
        destroyAudioContexts(this, resetData);
        if (this.data.surfaceThemeStyle) resetData.surfaceThemeStyle = '';
        this.setData(resetData, () => {
          if (targetSurfaceId) this.triggerEvent('rendered', { surfaceId: targetSurfaceId });
        });
        return;
      }

      const audioUiResets = {};
      const syncedUiState = syncOverlayUiStateFromTrees(this, oldTree, newTree, audioUiResets);
      reconcileAudioContexts(this, newTree, audioUiResets, syncedUiState);

      if (oldTree && typeof oldTree === 'object' && engine && typeof engine.computeTreePatches === 'function') {
        const patchOpts = Object.assign(
          { activeComponentId: this._currentActiveInputId },
          updateOptions
        );
        const patches = engine.computeTreePatches(oldTree, newTree, 'localRenderTree', patchOpts);
        Object.assign(patches, audioUiResets);
        if (surfaceThemeStyle && this.data.surfaceThemeStyle !== surfaceThemeStyle) {
          patches.surfaceThemeStyle = surfaceThemeStyle;
        } else if (!surfaceThemeStyle && this.data.surfaceThemeStyle) {
          patches.surfaceThemeStyle = '';
        }
        const patchKeys = Object.keys(patches);
        if (patchKeys.length > 0) {
          this.setData(patches, () => {
            if (targetSurfaceId) this.triggerEvent('rendered', { surfaceId: targetSurfaceId });
          });
          this.data.localRenderTree = newTree;
          return;
        } else {
          this.data.localRenderTree = newTree;
          if (targetSurfaceId) this.triggerEvent('rendered', { surfaceId: targetSurfaceId });
          return;
        }
      }

      const updateData = Object.assign({ localRenderTree: newTree }, audioUiResets);
      if (surfaceThemeStyle) {
        updateData.surfaceThemeStyle = surfaceThemeStyle;
      }
      this.setData(updateData, () => {
        if (targetSurfaceId) this.triggerEvent('rendered', { surfaceId: targetSurfaceId });
      });
    },

    _processMessages(newVal) {
      if (newVal && newVal.length > 0) {
        if (!this.internalEngine) {
          this._initInternalEngine();
        }

        // Validate stream continuity: if array shrunk or first message changed, reset for new stream (CR-9)
        const currentFirstSnapshot = JSON.stringify(newVal[0] || {});
        if (this.firstMsgSnapshot && (newVal.length < (this.processedMsgCount || 0) || this.firstMsgSnapshot !== currentFirstSnapshot)) {
          this.clear();
          this._initInternalEngine();
        }
        this.firstMsgSnapshot = currentFirstSnapshot;

        // Process incremental messages only
        const startIdx = this.processedMsgCount || 0;
        if (newVal.length > startIdx) {
          const newChunk = newVal.slice(startIdx);
          this.internalEngine.process(newChunk);
          this.processedMsgCount = newVal.length;
        }

        let targetSurfaceId = this.data.surfaceId;
        if (!targetSurfaceId && this.internalEngine.surfaces.size > 0) {
          targetSurfaceId = Array.from(this.internalEngine.surfaces.keys())[0];
        }
        if (targetSurfaceId) {
          this._scheduleSurfaceRefresh(targetSurfaceId, this.internalEngine, this._sessionEpoch || 0);
        }
      } else {
        this.clear();
      }
    },

    setEngine(engine) {
      this._detachEngine();
      this.engine = engine;
      if (this.engine) {
        this._attachEngine(this.engine);
        if (this.data.surfaceId) {
          this._applyLiveTree(this.engine, this.data.surfaceId, this._sessionEpoch || 0, this._renderGen || 0);
        }
      } else {
        bumpSessionEpoch(this);
        cancelPendingFrameRender(this);
      }
    },

    setRenderTree(tree) {
      this._renderGen = (this._renderGen || 0) + 1;
      cancelPendingFrameRender(this);
      this._applyTreeUpdate(this.data.localRenderTree, tree, this.data.surfaceId);
    },

    clear(keepExternalEngine = false) {
      bumpSessionEpoch(this);
      cancelPendingFrameRender(this);
      this._currentActiveInputId = null;
      this._lastUserInputValue = undefined;
      destroyAudioContexts(this);
      if (!keepExternalEngine) {
        this._engineGen = (this._engineGen || 0) + 1;
        if (this._engineUnsubs) {
          this._engineUnsubs.forEach((unsub) => {
            try { unsub(); } catch (_) {}
          });
          this._engineUnsubs = [];
        }
        this.engine = null;
      }
      if (this.internalEngine) {
        try {
          this.internalEngine.destroy();
        } catch (_) {}
        this.internalEngine = null;
      }
      this.processedMsgCount = 0;
      this.firstMsgSnapshot = null;
      this.setData({
        localRenderTree: null,
        uiState: {},
        surfaceThemeStyle: '',
      });
    },

    resetSession() {
      // Clear local state and view tree upon session change, preserving externally injected engine (CR-5)
      this._currentActiveInputId = null;
      this._lastUserInputValue = undefined;
      this.clear(true);
      // Fetch latest tree for surfaceId if engine is injected
      if (this.engine && this.data.surfaceId) {
        this._applyLiveTree(this.engine, this.data.surfaceId, this._sessionEpoch || 0, this._renderGen || 0, {
          resetOldTree: true,
          skipIfNull: true,
          updateOptions: { forceValueUpdate: true },
        });
      }
    },

    findNodeById(root, id) {
      return findNodeById(root, id);
    },

    handleTap(e) {
      const componentId = e.currentTarget.dataset.id;
      this.dispatchTapEvent(componentId);
    },

    onDeepNodeTap(e) {
      const { componentId } = e.detail;
      this.dispatchTapEvent(componentId);
    },

    dispatchTapEvent(componentId, customContext = null, actionOverride = null) {
      const engine = this.engine || this.internalEngine;
      const surfaceId = this.data.surfaceId || (engine && engine.surfaces && engine.surfaces.size > 0 ? Array.from(engine.surfaces.keys())[0] : '');

      if (!engine) {
        const err = {
          code: 'EXECUTION_ERROR',
          surfaceId: surfaceId || 'unknown',
          path: `/${componentId}`,
          message: 'A2UIEngine instance is required to resolve and dispatch action',
        };
        this.triggerEvent('error', { version: 'v1.0', error: err });
        console.error(`[A2UI] dispatchTapEvent failed: ${err.message}`);
        return;
      }

      const node = findNodeById(this.data.localRenderTree, componentId);
      const effectiveAction = actionOverride || (node && node.action) || null;

      const publishOutbound = (outbound, extra = {}, seenSet = null) => {
        if (!seenSet || !seenSet.has(outbound)) {
          if (typeof engine.dispatchOutbound === 'function') {
            engine.dispatchOutbound(outbound);
          }
          if (!this._hasOutboundSubscription) {
            this.triggerEvent('outbound', outbound);
            this.triggerEvent('a2uiEvent', outbound);
          }
        }
        this.triggerEvent('action', Object.assign({
          surfaceId,
          componentId,
          action: outbound.action || effectiveAction,
          eventMessage: outbound,
        }, extra));
      };

      const emitLegacyAction = () => {
        const eventMessage = typeof engine.createActionMessage === 'function'
          ? engine.createActionMessage(surfaceId, componentId, customContext, actionOverride)
          : null;
        if (eventMessage) {
          publishOutbound(eventMessage);
        }
      };

      const handleActionResult = (actionRes, seenSet = null) => {
        if (!actionRes) {
          return Boolean(effectiveAction && effectiveAction.functionCall);
        }
        if (actionRes.handled === false) {
          return false;
        }
        if (actionRes.handled) {
          const extra = actionRes.result !== undefined ? { result: actionRes.result } : {};
          if (actionRes.outbound) {
            publishOutbound(actionRes.outbound, extra, seenSet);
          } else {
            this.triggerEvent('action', Object.assign({
              surfaceId,
              componentId,
              action: effectiveAction,
            }, extra));
          }
          return true;
        }
        if (actionRes.type === 'functionCall') {
          this.triggerEvent('action', {
            surfaceId,
            componentId,
            action: effectiveAction,
            functionName: actionRes.functionName,
            result: actionRes.result,
          });
          return true;
        }
        if (actionRes.action || actionRes.renderer_to_agent || actionRes.event) {
          publishOutbound(actionRes, {}, seenSet);
          return true;
        }
        return false;
      };

      if (typeof engine.executeAction === 'function') {
        const callEpoch = (this._sessionEpoch || 0);
        const seenOutbounds = new Set();
        const unsubSeen = typeof engine.addOutboundListener === 'function'
          ? engine.addOutboundListener((msg) => seenOutbounds.add(msg))
          : null;
        let execResult = null;
        let threwSync = false;
        try {
          execResult = actionOverride
            ? engine.executeAction(surfaceId, componentId, customContext, actionOverride)
            : engine.executeAction(surfaceId, componentId, customContext);
        } catch (err) {
          threwSync = true;
          if (unsubSeen) {
            try { unsubSeen(); } catch (_) {}
          }
          this.triggerEvent('error', {
            version: 'v1.0',
            error: {
              code: 'EXECUTION_ERROR',
              surfaceId: surfaceId || 'unknown',
              path: `/${componentId}`,
              message: err && err.message ? err.message : String(err),
            },
          });
          return;
        }
        if (!threwSync && execResult && typeof execResult.then === 'function') {
          const isCallCurrent = () => (
            !this._isUnmounted
            && callEpoch === (this._sessionEpoch || 0)
            && (this.engine || this.internalEngine) === engine
          );
          execResult
            .then((resolved) => {
              if (!isCallCurrent()) return;
              if (!handleActionResult(resolved, seenOutbounds)) {
                emitLegacyAction();
              }
            })
            .catch((err) => {
              if (!isCallCurrent()) return;
              this.triggerEvent('error', {
                version: 'v1.0',
                error: {
                  code: 'EXECUTION_ERROR',
                  surfaceId: surfaceId || 'unknown',
                  path: `/${componentId}`,
                  message: err && err.message ? err.message : String(err),
                },
              });
            })
            .finally(() => {
              if (unsubSeen) {
                try { unsubSeen(); } catch (_) {}
              }
            });
          return;
        }
        if (unsubSeen) {
          try { unsubSeen(); } catch (_) {}
        }
        if (handleActionResult(execResult, seenOutbounds)) {
          return;
        }
      }

      emitLegacyAction();
    },

    handleInput(e) {
      const { id, path, kind, uikey } = e.currentTarget.dataset;
      let value = e.detail.value;
      if (kind === 'bool') {
        this._currentActiveInputId = null;
        value = normalizeBooleanInput(value);
      } else if (kind === 'choice-multi') {
        this._currentActiveInputId = null;
        const node = findNodeById(this.data.localRenderTree, id);
        value = mergeChoiceMultiSelection(node, value, this.data && this.data.uiState, uikey);
      } else {
        this._currentActiveInputId = id;
      }
      this.dispatchInputEvent(id, path, value);
    },

    handleInputFocus(e) {
      const componentId = (e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id)
        || (e.detail && e.detail.componentId);
      if (componentId) {
        this._currentActiveInputId = componentId;
        const node = findNodeById(this.data.localRenderTree, componentId);
        this._lastUserInputValue = node ? node.value : undefined;
      }
    },

    handleInputBlur() {
      this._currentActiveInputId = null;
      this._lastUserInputValue = undefined;
    },

    // ChoicePicker selection change (CR-2 & L1: uniform array structure)
    handlePickerChange(e) {
      const { id, path, uikey } = e.currentTarget.dataset;
      const index = Number(e.detail.value);
      const node = findNodeById(this.data.localRenderTree, id);
      let value = [index];
      if (node && Array.isArray(node.options)) {
        const key = this._safeKey(id, uikey || node.uiKey);
        const query = node.filterable && this.data.uiState ? this.data.uiState[`${key}_filter`] : '';
        const visibleOptions = node.filterable ? filterChoiceOptions(node.options, query) : node.options;
        const opt = visibleOptions[index];
        if (opt !== undefined) {
          const optVal = (typeof opt === 'object' && opt !== null)
            ? (opt.value !== undefined ? opt.value : opt.label)
            : opt;
          value = [optVal];
        }
      }
      this.dispatchInputEvent(id, path, value);
    },

    onChoiceFilterInput(e) {
      if (this._isUnmounted) return;
      const dataset = (e && e.currentTarget && e.currentTarget.dataset) || {};
      const key = this._safeKey(dataset.id, dataset.uikey);
      const value = (e && e.detail && e.detail.value !== undefined) ? String(e.detail.value) : '';
      this.setData({
        [`uiState.${key}_filter`]: value,
      });
    },

    // ChoicePicker Chips single/multiple choice click (L2 & CR: restore original option type)
    onChipSelect(e) {
      const { id, path, val } = e.currentTarget.dataset;
      const node = findNodeById(this.data.localRenderTree, id);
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
        this.dispatchInputEvent(id, path, curVals);
      } else {
        this.dispatchInputEvent(id, path, [matchedVal]);
      }
    },

    onDeepNodeChipSelect(e) {
      const { componentId, path, value } = e.detail;
      this.dispatchInputEvent(componentId, path, Array.isArray(value) ? value : [value]);
    },

    // Custom extension component Action message bridge
    onCustomAction(e) {
      const detail = e.detail || {};
      const componentId = detail.componentId;
      if (detail.localOnly) {
        if (detail.action) {
          this.triggerEvent('action', {
            surfaceId: this.data.surfaceId,
            componentId,
            action: detail.action,
          });
        }
        return;
      }
      if (componentId && (detail.useComponentAction || detail.actionOverride || !detail.action)) {
        this.dispatchTapEvent(componentId, detail.customContext || null, detail.actionOverride || null);
        return;
      }
      if (detail.action) {
        const engine = this.engine || this.internalEngine;
        const surfaceId = this.data.surfaceId;
        const outboundMsg = engine && typeof engine.createCustomActionMessage === 'function'
          ? engine.createCustomActionMessage(surfaceId, componentId, detail.action)
          : {
              version: '1.0',
              action: Object.assign({}, detail.action, {
                surfaceId,
                sourceComponentId: componentId || 'custom_component',
                timestamp: new Date().toISOString(),
              }),
            };
        if (engine && typeof engine.dispatchOutbound === 'function') {
          engine.dispatchOutbound(outboundMsg);
        }
        if (!this._hasOutboundSubscription) {
          this.triggerEvent('outbound', outboundMsg);
          this.triggerEvent('a2uiEvent', outboundMsg);
        }
        this.triggerEvent('action', {
          surfaceId,
          componentId,
          action: outboundMsg.action || (outboundMsg.renderer_to_agent && outboundMsg.renderer_to_agent.action),
          eventMessage: outboundMsg,
        });
      }
    },

    // Custom extension component two-way data binding bridge
    onCustomInput(e) {
      const { componentId, path, value } = e.detail || {};
      if (componentId && path !== undefined) {
        this.dispatchInputEvent(componentId, path, value);
      }
    },

    // Custom extension component local UI state update & deep layer state relay
    onCustomUIStateChange(e) {
      if (this._isUnmounted) return;
      const detail = (e && e.detail) || {};
      if (detail.kind === 'audioToggle') {
        this._toggleAudio(detail.id, detail.url, detail.uikey);
        return;
      }
      if (detail.kind === 'choiceFilter') {
        const key = this._safeKey(detail.id, detail.uikey);
        const value = detail.value !== undefined ? String(detail.value) : '';
        this._updateUiStateWithAudioReconcile(`${key}_filter`, value);
        return;
      }
      const { key, value } = detail;
      if (key && key !== '__proto__' && key !== 'constructor' && key !== 'prototype') {
        this._updateUiStateWithAudioReconcile(key, value);
      }
    },

    onAudioToggle(e) {
      const dataset = (e && e.currentTarget && e.currentTarget.dataset) || {};
      this._toggleAudio(dataset.id, dataset.url, dataset.uikey);
    },

    _toggleAudio(id, url, uikey) {
      if (this._isUnmounted) return;
      const key = this._safeKey(id, uikey);
      const stateKey = `${key}_playing`;
      const currentlyPlaying = Boolean(this.data.uiState && this.data.uiState[stateKey]);
      const nextPlaying = !currentlyPlaying;

      if (typeof wx !== 'undefined' && typeof wx.createInnerAudioContext === 'function') {
        if (!this._audioContexts) {
          this._audioContexts = new Map();
        }
        let entry = this._audioContexts.get(key);
        const targetUrl = url || '';
        if (entry && (entry.url || '') !== targetUrl) {
          stopAndDestroyAudioEntry(this, key, entry);
          entry = null;
        }
        if (!entry) {
          const ctx = wx.createInnerAudioContext();
          if (targetUrl) {
            ctx.src = targetUrl;
          }
          entry = { ctx, url: targetUrl, stateKey, active: true };
          const stopUi = () => {
            if (this._isUnmounted || !entry.active) return;
            if (!this._audioContexts || this._audioContexts.get(key) !== entry) return;
            this.setData({ [`uiState.${stateKey}`]: false });
          };
          if (typeof ctx.onEnded === 'function') ctx.onEnded(stopUi);
          if (typeof ctx.onError === 'function') ctx.onError(stopUi);
          if (typeof ctx.onStop === 'function') ctx.onStop(stopUi);
          this._audioContexts.set(key, entry);
        }

        if (nextPlaying) {
          if (targetUrl && !entry.ctx.src) {
            entry.ctx.src = targetUrl;
          }
          if (typeof entry.ctx.play === 'function') {
            entry.ctx.play();
          }
        } else {
          if (typeof entry.ctx.pause === 'function') {
            entry.ctx.pause();
          } else if (typeof entry.ctx.stop === 'function') {
            entry.ctx.stop();
          }
        }
      }

      this.setData({
        [`uiState.${stateKey}`]: nextPlaying,
      });
    },

    // DateTimeInput change (CR-3 & M5: full support for enableDate and enableTime and UTC ISO roundtrip)
    handleDateTimeChange(e) {
      const { id, path, part } = e.currentTarget.dataset;
      const newVal = e.detail.value;
      const node = findNodeById(this.data.localRenderTree, id);
      const finalValue = computeDateTimeValue(node, part, newVal);

      // Do not mutate oldTree in-place (node.dateValue = ...), otherwise computeTreePatches will skip update (H1)

      this.dispatchInputEvent(id, path, finalValue);
    },

    onDeepNodeInput(e) {
      const { componentId, path, value, resolved, kind } = e.detail;
      if (kind === 'bool' || kind === 'choice-multi') {
        this._currentActiveInputId = null;
      }
      let finalValue = value;
      // Fallback: if deep node passes unresolved index, resolve using top-level render tree (H3)
      if (!resolved) {
        const isIndex = typeof value === 'number' || (Array.isArray(value) && value.length === 1 && typeof value[0] === 'number');
        if (isIndex) {
          const rawIdx = typeof value === 'number' ? value : value[0];
          const node = findNodeById(this.data.localRenderTree, componentId);
          if (node && Array.isArray(node.options) && rawIdx >= 0 && rawIdx < node.options.length && node.options[rawIdx] !== undefined) {
            const opt = node.options[rawIdx];
            const optVal = (typeof opt === 'object' && opt !== null)
              ? (opt.value !== undefined ? opt.value : opt.label)
              : opt;
            finalValue = [optVal];
          }
        }
      }
      this.dispatchInputEvent(componentId, path, finalValue);
    },

    dispatchInputEvent(componentId, path, value) {
      const engine = this.engine || this.internalEngine;
      const surfaceId = this.data.surfaceId || (engine && engine.surfaces && engine.surfaces.size > 0 ? Array.from(engine.surfaces.keys())[0] : '');
      if (engine && path) {
        const oldTree = this.data.localRenderTree;
        const targetNode = findNodeById(oldTree, componentId);
        this._currentActiveInputId = (targetNode && targetNode.component !== 'TextField' && targetNode.component !== 'Search')
          ? null
          : componentId;
        this._lastUserInputValue = value;
        this._isHandlingInput = true;
        try {
          engine.handleInputChange(surfaceId, path, value, { silent: true });
        } finally {
          this._isHandlingInput = false;
        }
        this._renderGen = (this._renderGen || 0) + 1;
        cancelPendingFrameRender(this);
        const startVersion = engine.surfaces && engine.surfaces.get(surfaceId)
          ? (engine.surfaces.get(surfaceId).mutationVersion || 0)
          : null;
        let newTree = null;
        let renderFailed = false;
        try {
          newTree = engine.getRenderTree(surfaceId);
        } catch (err) {
          renderFailed = true;
          if (typeof engine._reportRenderError === 'function') {
            engine._reportRenderError(surfaceId, err, startVersion);
          } else if (typeof engine.emitError === 'function') {
            engine.emitError(surfaceId, 'EXECUTION_ERROR', '/', err && err.message ? err.message : String(err));
          }
        }

        if (!renderFailed) {
          const audioUiResets = {};
          if (newTree) {
            const syncedUiState = syncOverlayUiStateFromTrees(this, oldTree, newTree, audioUiResets);
            reconcileAudioContexts(this, newTree, audioUiResets, syncedUiState);
          } else {
            destroyAudioContexts(this, audioUiResets);
          }

          // Targeted differential refresh: compute patches to prevent cursor jumping on controlled inputs (CR-M2)
          if (oldTree && newTree && typeof engine.computeTreePatches === 'function') {
            const patches = engine.computeTreePatches(oldTree, newTree, 'localRenderTree', {
              activeComponentId: this._currentActiveInputId,
            });
            Object.assign(patches, audioUiResets);
            if (Object.keys(patches).length > 0) {
              this.setData(patches);
            }
            this.data.localRenderTree = newTree;
          } else {
            this.setData(Object.assign({ localRenderTree: newTree || null }, audioUiResets));
          }
        }
      }

      this.triggerEvent('inputChange', {
        surfaceId,
        componentId,
        path,
        value,
      });
    },

    // Safe property key mapping (CR-L5: prevents dot or bracket syntax from corrupting setData path parsing)
    _safeKey(id, uikey) {
      if (uikey) return String(uikey);
      if (!id) return 'def';
      return escapeUiStateSuffix(id).replace(/[^a-zA-Z0-9_]/g, '_');
    },

    _updateUiStateWithAudioReconcile(stateKey, stateVal) {
      const updates = { [`uiState.${stateKey}`]: stateVal };
      if (this.data.localRenderTree && this._audioContexts && this._audioContexts.size > 0) {
        const nextUiState = Object.assign({}, (this.data && this.data.uiState) || {}, { [stateKey]: stateVal });
        reconcileAudioContexts(this, this.data.localRenderTree, updates, nextUiState);
      }
      this.setData(updates);
    },

    // Tabs interaction and state control (CR-H6 / CR-L5)
    onTabTap(e) {
      const { id, idx, uikey } = e.currentTarget.dataset;
      const key = this._safeKey(id, uikey);
      this._updateUiStateWithAudioReconcile(key, Number(idx));
    },

    onDeepNodeTabTap(e) {
      const { id, idx, uikey } = e.detail;
      const key = this._safeKey(id, uikey);
      this._updateUiStateWithAudioReconcile(key, Number(idx));
    },

    // Modal interaction and state control (CR-H6 / CR-L5)
    onModalOpen(e) {
      const { id, uikey } = e.currentTarget.dataset;
      const key = this._safeKey(id, uikey);
      this.setData({
        [`uiState.${key}_open`]: true,
      });
    },

    onModalClose(e) {
      const { id, uikey } = e.currentTarget.dataset;
      const key = this._safeKey(id, uikey);
      this._updateUiStateWithAudioReconcile(`${key}_open`, false);
    },

    onDeepNodeModalOpen(e) {
      const { id, uikey } = e.detail;
      const key = this._safeKey(id, uikey);
      this.setData({
        [`uiState.${key}_open`]: true,
      });
    },

    onDeepNodeModalClose(e) {
      const { id, uikey } = e.detail;
      const key = this._safeKey(id, uikey);
      this._updateUiStateWithAudioReconcile(`${key}_open`, false);
    },

    noop() {},
  },
});