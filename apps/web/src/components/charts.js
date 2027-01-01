import { ic } from '../lib/icons.js';
import { escapeHtml } from '../lib/format.js';

let uid = 0;
const nextId = (prefix) => `${prefix}-${(uid += 1)}`;

const PALETTE = ['#10B981', '#3B82F6', '#F59E0B', '#8B5CF6', '#EC4899', '#14B8A6', '#F97316', '#64748B'];

function niceMax(value) {
  if (!value || value <= 0) return 4;
  const exponent = Math.floor(Math.log10(value));
  const fraction = value / 10 ** exponent;
  let niceFraction;
  if (fraction <= 1) niceFraction = 1;
  else if (fraction <= 2) niceFraction = 2;
  else if (fraction <= 5) niceFraction = 5;
  else niceFraction = 10;
  return niceFraction * 10 ** exponent;
}

function compactNumber(value) {
  const abs = Math.abs(Number(value) || 0);
  if (abs >= 1000000) return `${(value / 1000000).toFixed(1)}M`;
  if (abs >= 1000) return `${(value / 1000).toFixed(abs >= 10000 ? 0 : 1)}k`;
  return String(Math.round(value * 10) / 10);
}

export function chartEmpty(message = 'No data for this period yet') {
  return `<div class="flex h-56 flex-col items-center justify-center text-center text-muted">
    <div class="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-surface2">${ic('BarChart3', 'h-5 w-5')}</div>
    <p class="text-sm font-medium text-ink">${escapeHtml(message)}</p>
    <p class="mt-1 text-xs text-subtle">New orders will appear here automatically.</p>
  </div>`;
}

export function areaChart({ data = [], height = 230, formatValue = (v) => compactNumber(v), color = 'primary', emptyMessage, showDots = true }) {
  if (!data.length || data.every((d) => !Number(d.value))) {
    return chartEmpty(emptyMessage || 'No sales in this period yet');
  }
  const width = 640;
  const pad = { top: 18, right: 16, bottom: 28, left: 44 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const maxRaw = Math.max(...data.map((d) => Number(d.value) || 0), 1);
  const max = niceMax(maxRaw * 1.15);
  const steps = 4;
  const gridLines = [];
  for (let i = 0; i <= steps; i += 1) {
    const y = pad.top + innerH - (innerH * i) / steps;
    const val = (max * i) / steps;
    gridLines.push(`
      <line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${width - pad.right}" y2="${y.toFixed(1)}" stroke="rgb(var(--c-line))" stroke-width="1" stroke-dasharray="${i === 0 ? '0' : '3 4'}" />
      <text x="${pad.left - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="10.5" fill="rgb(var(--c-subtle))">${escapeHtml(formatValue(val))}</text>
    `);
  }
  const count = data.length;
  const stepX = count > 1 ? innerW / (count - 1) : 0;
  const points = data.map((d, i) => {
    const x = count > 1 ? pad.left + stepX * i : pad.left + innerW / 2;
    const y = pad.top + innerH - ((Number(d.value) || 0) / max) * innerH;
    return { x, y, ...d };
  });
  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${points[points.length - 1].x.toFixed(1)},${(pad.top + innerH).toFixed(1)} L${points[0].x.toFixed(1)},${(pad.top + innerH).toFixed(1)} Z`;
  const gradId = nextId('area');
  const labelEvery = count > 10 ? Math.ceil(count / 7) : 1;

  const labels = points
    .map((p, i) => {
      if (i % labelEvery !== 0 && i !== count - 1) return '';
      return `<text x="${p.x.toFixed(1)}" y="${height - 8}" text-anchor="middle" font-size="10.5" fill="rgb(var(--c-subtle))">${escapeHtml(p.label)}</text>`;
    })
    .join('');
  const dots = showDots
    ? points
        .map(
          (p) => `<g>
            <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="9" fill="transparent"><title>${escapeHtml(p.label)}: ${escapeHtml(formatValue(p.value))}${p.sub ? ` · ${escapeHtml(p.sub)}` : ''}</title></circle>
            <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.2" fill="rgb(var(--c-surface))" stroke="rgb(var(--c-${color}))" stroke-width="2.2" />
          </g>`,
        )
        .join('')
    : '';

  return `<svg viewBox="0 0 ${width} ${height}" class="h-auto w-full overflow-visible" role="img" aria-label="Chart">
    <defs>
      <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="rgb(var(--c-${color}))" stop-opacity="0.28"/>
        <stop offset="100%" stop-color="rgb(var(--c-${color}))" stop-opacity="0.02"/>
      </linearGradient>
    </defs>
    ${gridLines.join('')}
    <path d="${areaPath}" fill="url(#${gradId})"/>
    <path d="${linePath}" fill="none" stroke="rgb(var(--c-${color}))" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
    ${dots}
    ${labels}
  </svg>`;
}

export function barChart({ data = [], height = 230, formatValue = (v) => compactNumber(v), color = 'primary', emptyMessage }) {
  if (!data.length || data.every((d) => !Number(d.value))) {
    return chartEmpty(emptyMessage || 'No data in this period yet');
  }
  const width = 640;
  const pad = { top: 18, right: 12, bottom: 30, left: 44 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const max = niceMax(Math.max(...data.map((d) => Number(d.value) || 0), 1) * 1.1);
  const steps = 4;
  let grid = '';
  for (let i = 0; i <= steps; i += 1) {
    const y = pad.top + innerH - (innerH * i) / steps;
    grid += `<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${width - pad.right}" y2="${y.toFixed(1)}" stroke="rgb(var(--c-line))" stroke-width="1" stroke-dasharray="${i === 0 ? '0' : '3 4'}"/>
      <text x="${pad.left - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="10.5" fill="rgb(var(--c-subtle))">${escapeHtml(formatValue((max * i) / steps))}</text>`;
  }
  const n = data.length;
  const slot = innerW / n;
  const barW = Math.max(4, Math.min(34, slot * 0.58));
  const labelEvery = n > 14 ? Math.ceil(n / 8) : 1;
  const bars = data
    .map((d, i) => {
      const value = Number(d.value) || 0;
      const h = Math.max(value > 0 ? 2 : 0, (value / max) * innerH);
      const x = pad.left + slot * i + (slot - barW) / 2;
      const y = pad.top + innerH - h;
      const fill = d.color || `rgb(var(--c-${color}))`;
      const label = i % labelEvery === 0 || i === n - 1 ? `<text x="${(x + barW / 2).toFixed(1)}" y="${height - 8}" text-anchor="middle" font-size="10.5" fill="rgb(var(--c-subtle))">${escapeHtml(d.label)}</text>` : '';
      return `<g>
        <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(5, barW / 2).toFixed(1)}" fill="${fill}" opacity="0.92">
          <title>${escapeHtml(d.label)}: ${escapeHtml(formatValue(value))}${d.sub ? ` · ${escapeHtml(d.sub)}` : ''}</title>
        </rect>
        ${label}
      </g>`;
    })
    .join('');
  return `<svg viewBox="0 0 ${width} ${height}" class="h-auto w-full" role="img" aria-label="Bar chart">${grid}${bars}</svg>`;
}

export function donutChart({ items = [], size = 168, thickness = 22, formatValue = (v) => compactNumber(v), centerLabel = 'Total', emptyMessage }) {
  const total = items.reduce((sum, item) => sum + (Number(item.value) || 0), 0);
  if (!items.length || total <= 0) {
    return chartEmpty(emptyMessage || 'No breakdown available yet');
  }
  const radius = (size - thickness) / 2;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const segments = items.map((item, index) => {
    const value = Number(item.value) || 0;
    const fraction = value / total;
    const dash = fraction * circumference;
    const color = item.color || PALETTE[index % PALETTE.length];
    const seg = `<circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="none" stroke="${color}" stroke-width="${thickness}" stroke-dasharray="${dash.toFixed(2)} ${(circumference - dash).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${size / 2} ${size / 2})" stroke-linecap="butt">
      <title>${escapeHtml(item.label)}: ${escapeHtml(formatValue(value))} (${Math.round(fraction * 100)}%)</title>
    </circle>`;
    offset += dash;
    return seg;
  });
  const legend = items
    .map((item, index) => {
      const value = Number(item.value) || 0;
      const color = item.color || PALETTE[index % PALETTE.length];
      const pct = total > 0 ? Math.round((value / total) * 100) : 0;
      return `<li class="flex items-center justify-between gap-3 text-sm">
        <span class="flex min-w-0 items-center gap-2 text-muted"><span class="h-2.5 w-2.5 shrink-0 rounded-full" style="background:${color}"></span><span class="truncate text-ink">${escapeHtml(item.label)}</span></span>
        <span class="shrink-0 font-semibold tabular-nums text-ink">${escapeHtml(formatValue(value))} <span class="ml-1 text-xs font-medium text-subtle">${pct}%</span></span>
      </li>`;
    })
    .join('');

  return `<div class="flex flex-col items-center gap-5 sm:flex-row sm:items-center sm:gap-7">
    <div class="relative shrink-0" style="width:${size}px;height:${size}px">
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="Donut chart">
        <circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="none" stroke="rgb(var(--c-surface-3))" stroke-width="${thickness}"/>
        ${segments.join('')}
      </svg>
      <div class="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <span class="text-[11px] font-medium text-muted">${escapeHtml(centerLabel)}</span>
        <span class="text-base font-bold tabular-nums text-ink">${escapeHtml(formatValue(total))}</span>
      </div>
    </div>
    <ul class="w-full min-w-0 flex-1 space-y-2.5">${legend}</ul>
  </div>`;
}

export function barList({ items = [], formatValue = (v) => compactNumber(v), color = '#10B981' }) {
  const total = items.reduce((sum, item) => sum + (Number(item.value) || 0), 0);
  if (!items.length || total <= 0) return chartEmpty();
  return `<ul class="space-y-3.5">
    ${items
      .map((item, index) => {
        const value = Number(item.value) || 0;
        const pct = total > 0 ? Math.max(2, Math.round((value / total) * 100)) : 0;
        const fill = item.color || PALETTE[index % PALETTE.length] || color;
        return `<li>
          <div class="mb-1.5 flex items-center justify-between gap-3 text-sm">
            <span class="truncate font-medium text-ink">${escapeHtml(item.label)}</span>
            <span class="shrink-0 tabular-nums text-muted">${escapeHtml(formatValue(value))}${item.sub ? `<span class="ml-1.5 text-xs text-subtle">${escapeHtml(item.sub)}</span>` : ''}</span>
          </div>
          <div class="h-2 w-full overflow-hidden rounded-full bg-surface3">
            <div class="h-full rounded-full transition-all duration-500" style="width:${pct}%;background:${fill}"></div>
          </div>
        </li>`;
      })
      .join('')}
  </ul>`;
}

export { PALETTE };
