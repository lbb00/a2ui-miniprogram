const { a2uiCustomBehavior } = require('../../../../miniprogram/core/a2ui-custom-behavior');
const { FOUNDATION_CUSTOM_COMPONENTS } = require('../../../../miniprogram/catalogs/foundation/index');

const FOUNDATION_SET = new Set([...FOUNDATION_CUSTOM_COMPONENTS, 'Checkbox']);
const CHART_COMPONENTS = new Set(['VegaChart', 'BarChart', 'LineChart']);

function extractRawSeries(node) {
  if (!node) return [];
  if (Array.isArray(node.data)) return node.data;
  if (Array.isArray(node.values)) return node.values;
  if (Array.isArray(node.series)) return node.series;
  if (node.spec && node.spec.data && Array.isArray(node.spec.data.values)) {
    return node.spec.data.values;
  }
  return [];
}

function normalizeChartPoints(node) {
  const raw = extractRawSeries(node);
  const labels = Array.isArray(node && node.labels) ? node.labels : [];
  const items = raw.map((entry, idx) => {
    if (entry && typeof entry === 'object') {
      const label = entry.label ?? entry.category ?? entry.x ?? entry.name ?? labels[idx] ?? String(idx + 1);
      const val = Number(entry.value ?? entry.y ?? entry.amount ?? 0);
      return {
        index: idx,
        label: String(label),
        value: Number.isFinite(val) ? val : 0,
      };
    }
    const val = Number(entry);
    return {
      index: idx,
      label: labels[idx] !== undefined ? String(labels[idx]) : `#${idx + 1}`,
      value: Number.isFinite(val) ? val : 0,
    };
  });

  const maxVal = items.reduce((m, item) => (item.value > m ? item.value : m), 0);
  const scale = maxVal > 0 ? maxVal : 1;

  return items.map((item) => {
    const pct = Math.max(8, Math.round((Math.max(item.value, 0) / scale) * 100));
    return {
      ...item,
      heightPct: pct,
      bottomPct: Math.max(6, Math.min(92, pct)),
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
    node(newNode) {
      this._syncDispatcher(newNode);
    },
  },

  data: {
    mode: 'fallback',
    chartKind: 'bar',
    chartPoints: [],
    selectedIndex: -1,
    accentColor: '#1777ee',
  },

  lifetimes: {
    attached() {
      if (this.data.node) {
        this._syncDispatcher(this.data.node);
      }
    },
  },

  methods: {
    _syncDispatcher(node) {
      if (!node || typeof node !== 'object') {
        this.setData({ mode: 'fallback', chartPoints: [] });
        return;
      }

      const comp = node.component;
      if (CHART_COMPONENTS.has(comp)) {
        const mark = node.mark || (node.spec && (typeof node.spec.mark === 'string' ? node.spec.mark : node.spec.mark && node.spec.mark.type));
        const chartKind = (comp === 'LineChart' || mark === 'line') ? 'line' : 'bar';
        this.setData({
          mode: 'chart',
          chartKind,
          chartPoints: normalizeChartPoints(node),
          selectedIndex: -1,
          accentColor: node.color || '#1777ee',
        });
        return;
      }

      if (FOUNDATION_SET.has(comp)) {
        this.setData({ mode: 'foundation', chartPoints: [] });
        return;
      }

      this.setData({ mode: 'fallback', chartPoints: [] });
    },

    onChartPointTap(e) {
      const node = this.data.node;
      if (!node) return;
      const idx = Number(e.currentTarget.dataset.index);
      const point = (this.data.chartPoints || [])[idx];
      if (!point) return;

      this.setData({ selectedIndex: idx });
      this.dispatchAction({
        chartType: node.component,
        index: point.index,
        label: point.label,
        value: point.value,
      });
    },
  },
});
