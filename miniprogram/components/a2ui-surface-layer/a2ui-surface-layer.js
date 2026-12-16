const { a2uiNodeEventsBehavior } = require('../../core/a2ui-node-events-behavior');

Component({
  behaviors: [a2uiNodeEventsBehavior],

  options: {
    virtualHost: true,
    styleIsolation: 'shared',
  },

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
  },
});
