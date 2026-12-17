/**
 * A2UI MiniProgram Standard Behavior Base Class for Custom Components
 * 
 * Core Capabilities:
 * 1. Standardizes input properties: node, surfaceId, uiState, scope
 * 2. Automatically sets { bubbles: true, composed: true } across Shadow DOM
 * 3. Built-in IME Composition Guard to prevent cursor jumping and text loss
 */

/* global Behavior */
const { encodeUiKey } = require('./pointer');

const a2uiCustomBehavior = (typeof Behavior === 'function')
  ? Behavior({
      properties: {
        node: {
          type: Object,
          value: null,
        },
        surfaceId: {
          type: String,
          value: '',
        },
        uiState: {
          type: Object,
          value: {},
        },
        scope: {
          type: Object,
          value: null,
        },
      },

      data: {
        isComposing: false,
      },

      methods: {
        /**
         * Dispatch A2UI action message
         * @param {Object|null} customContext - Dynamic runtime context (e.g. clicked data coordinates)
         */
        dispatchAction(customContext = null) {
          const node = this.data.node;
          if (!node) return;

          const actionPayload = customContext
            ? {
                name: (node.action && node.action.event && node.action.event.name) || (node.action && node.action.name) || 'custom_action',
                context: customContext,
              }
            : (node.action && (node.action.event || node.action));

          this.triggerEvent(
            'action',
            {
              componentId: node.id,
              ...(node.action ? { useComponentAction: true, ...(customContext ? { customContext } : {}) } : { localOnly: true }),
              action: actionPayload,
            },
            {
              bubbles: true,
              composed: true,
            }
          );
        },

        /**
         * Dispatch two-way data-bound input change
         * @param {*} value - New value
         * @param {string|null} propOrPath - Explicit JSON pointer path or bound property name (defaults to node.valuePath)
         */
        dispatchInput(value, propOrPath = null) {
          const node = this.data.node;
          if (!node) return;
          let targetPath = null;
          if (typeof propOrPath === 'string' && propOrPath) {
            if (propOrPath.startsWith('/')) {
              targetPath = propOrPath;
            } else if (node.boundPaths && node.boundPaths[propOrPath]) {
              targetPath = node.boundPaths[propOrPath];
            }
          }
          if (!targetPath) {
            targetPath = node.valuePath;
          }
          if (!targetPath) return;

          this.triggerEvent(
            'inputChange',
            {
              componentId: node.id,
              path: targetPath,
              value,
            },
            {
              bubbles: true,
              composed: true,
            }
          );
        },

        /**
         * IME composition start
         */
        onCompositionStart() {
          this._compositionEpoch = (this._compositionEpoch || 0) + 1;
          this._activeCompositionEpoch = this._compositionEpoch;
          this.data.isComposing = true;
        },

        /**
         * Invalidate any in-flight IME composition (e.g. external reset or clear)
         */
        _invalidateComposition() {
          this._compositionEpoch = (this._compositionEpoch || 0) + 1;
          this._activeCompositionEpoch = null;
          this.data.isComposing = false;
        },

        /**
         * IME composition end
         */
        onCompositionEnd(e) {
          const isValid = Boolean(
            this.data.isComposing
            && this._activeCompositionEpoch != null
            && this._activeCompositionEpoch === this._compositionEpoch
          );
          this.data.isComposing = false;
          this._activeCompositionEpoch = null;
          if (!isValid) return;
          if (e && e.detail && e.detail.value !== undefined) {
            this.dispatchInput(e.detail.value);
          }
        },

        /**
         * Resolves the collision-free UI state key prefix matching <a2ui-surface>.
         */
        _resolveUiKey() {
          const node = this.data && this.data.node;
          if (!node) return 'def';
          return node.uiKey || encodeUiKey(node.id);
        },

        /**
         * Emits a uiState update upward to <a2ui-surface> so ephemeral UI toggles stay unified with audio/lifecycle reconciliation.
         */
        emitUIStateChange(key, value) {
          if (!key) return;
          this.triggerEvent(
            'uiStateChange',
            {
              key,
              value,
              surfaceId: this.data.surfaceId,
            },
            {
              bubbles: true,
              composed: true,
            }
          );
        },

        /**
         * Notifies <a2ui-surface> when a custom container mounts/unmounts its child subtree.
         */
        setSubtreeVisible(visible) {
          this.emitUIStateChange(`${this._resolveUiKey()}_hidden`, !visible);
        },

        /**
         * Safe input handler: blocks data flushing during IME composition
         */
        handleSafeInput(e) {
          if (this.data.isComposing) return;
          const val = e && e.detail ? e.detail.value : e;
          this.dispatchInput(val);
        },
      },
    })
  : {};

module.exports = {
  a2uiCustomBehavior,
};
