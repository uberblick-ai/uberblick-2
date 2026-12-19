/**
 * A document-owned data view. Only the JSON mapping is block content. Drawing,
 * diagnostics and subscriptions never dispatch a content transaction or repair
 * data; asynchronous DOM writes stay inside ignored chrome (see terminal.ts).
 */
import { Extension } from "@tiptap/core";
import type { NodeViewRenderer, NodeViewRendererProps } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { NodeView } from "@tiptap/pm/view";
import {
  Chart, LineController, LineElement, PointElement, BarController, BarElement, LinearScale, Legend, Tooltip,
} from "chart.js";
import type { ChartConfiguration, ChartDataset, Scale } from "chart.js";
import { toFont } from "chart.js/helpers";
import { chartViewType, parseBarConfig, parseDotConfig, parseScatterConfig, prepareChartView } from "@uberblick/schema";
import type { ChartView, DocData } from "@uberblick/schema";
import type * as Y from "yjs";
import {
  parseChartConfig, formatChartX, formatChartNumber, chartAccessibleName,
  CHART_RECORD_LIMIT, chartAccessibleDescription, chartDiagnosticsText,
  CHART_MIN_HEIGHT, CHART_MAX_HEIGHT,
} from "./chart-data.js";
import type { ChartReady } from "./chart-data.js";
import {
  blockCaption, carriesComment, chartChrome, chromeFilters, copyButton, openSource, sourceButton, sourceEditingPlugin,
} from "./source-chrome.js";
import { tableDiagnosticsText } from "./table-data.js";
import { dataTableView } from "./table-view.js";
import { bindDocView } from "./view-bindings.js";
import { observationEndpoints, observationTicks } from "./chart-ticks.js";
import { chartAxes, chartPanelRanges, chartValueRanges, chartPointRadius, formatChartTick } from "./chart-presentation.js";
import type { ChartAxes, ChartPanelRange } from "./chart-presentation.js";
import { DRAW_ATTRIBUTES, recordDraw } from "./render-state.js";
import { endUndoCapture } from "./blocks.js";
import { blockResize } from "./block-resize.js";
import { chartHeightEdits } from "./chart-height.js";
import { chartHeightField } from "./chart-height-field.js";
import { scatterView, scatterDiagnosticsText } from "./scatter-view.js";
import { barView, barDefaultHeight, barDiagnosticsText, chartTooltipLines } from "./bar-view.js";
import { dotView, dotDefaultHeight, dotDiagnosticsText } from "./dot-view.js";
import { chartNotes, chartNoteRoom } from "./chart-notes.js";
import type { NotedPoint } from "./chart-notes.js";

// Line observation axes are linear. Epoch milliseconds plus Intl date labels require no
// date adapter. No auto registry, decimator, transform or chart plugin package.
Chart.register(LineController, LineElement, PointElement, BarController, BarElement, LinearScale, Legend, Tooltip);
type Point = NotedPoint;
type Mark = "line" | "bar";

const LIGHT = ["#1d4ed8", "#b91c1c", "#047857", "#7e22ce", "#a16207", "#0e7490", "#be185d", "#334155"];
const DARK = ["#93c5fd", "#fca5a5", "#6ee7b7", "#d8b4fe", "#fde047", "#67e8f9", "#f9a8d4", "#cbd5e1"];

function projectionDiagnostics(view: ChartView): string {
  switch (view.type) {
    case "dot": return dotDiagnosticsText(view.projection);
    case "bar": return barDiagnosticsText(view.projection);
    case "scatter": return scatterDiagnosticsText(view.projection);
    case "table": return tableDiagnosticsText(view.projection);
    case "line": return chartDiagnosticsText(view.projection);
  }
}

function seriesDatasets(result: ChartReady, indices: number[], axes: ChartAxes, palette: string[], ranges: ChartPanelRange[]): ChartDataset<Mark, Point[]>[] {
  const hasBars = result.config.y.some(series => series.type === "bar");
  return indices.map(index => {
    const series = result.series[index];
    if (series === undefined) throw new Error("Chart series is absent");
    const plottedValues = series.type === "bar" ? 0 : series.points.filter(point => point.y !== null).length;
    return {
      type: series.type,
      ...(hasBars ? { order: series.type === "bar" ? 1 : 0 } : {}),
      label: axes.legendLabels[index] ?? series.label,
      xAxisID: "x",
      yAxisID: result.config.layout === "panels" ? "y" : axes.seriesAxes[index],
      // Native null bars still affect slot width and participate in hover.
      data: series.type === "bar" ? series.points.filter(point => point.y !== null) : series.points.map(({ x, y, note }) => ({ x, y, ...(note === undefined ? {} : { note }) })),
      borderColor: palette[index], backgroundColor: palette[index], borderWidth: series.type === "bar" ? 0 : 2,
      ...(series.type === "bar" ? {} : {
        // A dense gap-free panel has no visible points. A constant lets
        // Chart.js share its point options instead of resolving every point.
        pointRadius: result.config.layout === "panels" && plottedValues > 40 && plottedValues === series.points.length
          ? 0 : context => chartPointRadius(series.points, context.dataIndex, plottedValues),
        pointHoverRadius: 4, pointHitRadius: 6, spanGaps: false,
        // Explicit bounds otherwise cut off markers and strokes at the y ends.
        ...(ranges[index]?.declared ? { clip: { left: 0, right: 0, top: 5, bottom: 5 } } : {}),
      }),
    };
  });
}

function valueScaleRange(range: ChartPanelRange | undefined, panels: boolean, bars: boolean) {
  if (range?.declared) return {
    // Widened sides use native nice ticks so their labels match the gridlines.
    ...(range.min === range.declared[0] ? { min: range.min } : { suggestedMin: range.min }),
    ...(range.max === range.declared[1] ? { max: range.max } : { suggestedMax: range.max }),
    beginAtZero: bars,
  };
  return {
    beginAtZero: bars || (range?.min ?? 0) >= 0,
    ...(panels ? { suggestedMin: range?.min, suggestedMax: range?.max } : {}),
  };
}

function referenceDatasets(result: ChartReady, indices: number[], axes: ChartAxes, color: string): ChartDataset<"line", Point[]>[] {
  const hasBars = result.series.some(series => series.type === "bar");
  const seen = new Map<string, Set<number>>();
  return indices.flatMap(index => {
    const reference = result.config.y[index]?.reference;
    if (reference === undefined) return [];
    const axis = result.config.layout === "panels" ? "y" : axes.seriesAxes[index] ?? "y";
    const values = seen.get(axis) ?? new Set<number>();
    if (values.has(reference)) return [];
    values.add(reference);
    seen.set(axis, values);
    return [{
      type: "line",
      xAxisID: hasBars ? "x" : "referenceX", yAxisID: axis,
      // A second x axis changes native bar grouping. On their shared scale,
      // Chart.js clamps infinite endpoints off-plot and clips the full line.
      data: [{ x: hasBars ? -Infinity : -1, y: reference }, { x: hasBars ? Infinity : 2, y: reference }],
      borderColor: color, backgroundColor: color, borderWidth: 2,
      pointRadius: 0, pointHoverRadius: 0, pointHitRadius: 0,
      clip: { left: 0, right: 0, top: 1, bottom: 1 },
      order: hasBars ? 0 : 1,
    }];
  });
}

function lineConfigurations(result: ChartReady, colors: CSSStyleDeclaration, palette: string[], canvas: HTMLCanvasElement) {
  const { config } = result;
  const layout = config.layout === "panels" ? "panels" : "overlay";
  const axes = chartAxes(config.y);
  const axisTickColor = (axis: "y" | "yRight"): string => {
    if (layout === "panels" || axes.rightUnit === undefined) return colors.color;
    const index = axes.seriesAxes.indexOf(axis);
    return index >= 0 && axes.seriesAxes.lastIndexOf(axis) === index ? palette[index] ?? colors.color : colors.color;
  };
  const hasBars = config.y.some(series => series.type === "bar");
  const font = {
    family: colors.fontFamily,
    size: Number.parseFloat(colors.fontSize),
    lineHeight: colors.lineHeight,
  };
  const ranges = layout === "panels" ? chartPanelRanges(result.series, config.y)
    : chartValueRanges(result.series, config.y, axes.seriesAxes);
  // Shared ranges need the same pixel span even in panels without notes.
  const noteRoom = layout === "panels" ? chartNoteRoom(result.series) : undefined;
  const panelUnit = (index: number): string => result.series[index]?.unit || "";
  const formatValue = (index: number, value: number): string =>
    `${formatChartNumber(value)}${panelUnit(index) ? ` ${panelUnit(index)}` : ""}`;
  // Equal gutters give equal-width panels identical observation selections,
  // even when their unit labels have different widths.
  const measure = layout === "panels" ? canvas.getContext("2d") : null;
  let panelAxisWidth = 0;
  if (layout === "panels" && measure !== null) {
    measure.save();
    measure.font = `${font.size}px ${font.family}`;
    ranges.forEach((range, index) => {
      let { min, max } = range;
      // Reserve native constant-range expansion and one extra digit when nice
      // rounding crosses a decimal boundary (for example, 99 becomes 100).
      if (min === max) {
        const padding = max === 0 ? 1 : Math.abs(max * 0.05);
        max += padding;
        if (min < 0) min -= padding;
      }
      const ticks = [min, min / 2 + max / 2, max].map(value => ({ value }));
      for (const tick of ticks) panelAxisWidth = Math.max(panelAxisWidth,
        measure.measureText(formatChartTick(tick.value, panelUnit(index), ticks)).width + 12 + font.size);
    });
    measure.restore();
  }
  const xValues = [...new Set(result.series.flatMap(series =>
    series.points.filter(point => point.y !== null).map(point => point.x)))].sort((a, b) => a - b);
  const endpoints = layout === "panels" ? observationEndpoints(xValues, config.x.type) : null;
  const fittedTicks = new Map<number, ReturnType<typeof observationTicks>>();
  const labelWidths = new Map<string, number>();
  const configurationFor = (indices: number[]): ChartConfiguration<Mark, Point[]> => {
    const leftRange = ranges[layout === "panels" ? indices[0] ?? 0 : axes.seriesAxes.indexOf("y")];
    const rightRange = ranges[axes.seriesAxes.indexOf("yRight")];
    const barsOnAxis = (axis: "y" | "yRight"): boolean => result.series.some((series, index) =>
      series.type === "bar" && (layout === "panels"
        ? panelUnit(index) === panelUnit(indices[0] ?? 0) : axes.seriesAxes[index] === axis));
    const xLabels = new Map<number, string[]>();
    const setTicks = (scale: Scale, ticks: ReturnType<typeof observationTicks>): void => {
      xLabels.clear();
      for (const tick of ticks) xLabels.set(tick.value, tick.label);
      // Chart.js attaches a scale-specific context to each tick object.
      scale.ticks = layout === "panels" ? ticks.map(tick => ({ ...tick })) : ticks;
    };
    const selectTicks = (scale: Scale): void => {
      const ctx = scale.chart.ctx;
      ctx.save();
      ctx.font = `${font.size}px ${font.family}`;
      let ticks = layout === "panels" ? fittedTicks.get(scale.width) : undefined;
      if (ticks === undefined) {
        const fitLabels = (width: number) => observationTicks(xValues, config.x.type, scale.min, scale.max, width,
          label => {
            let measured = labelWidths.get(label);
            if (measured === undefined) {
              measured = ctx.measureText(label).width + (layout === "panels" ? 6 : 0);
              labelWidths.set(label, measured);
            }
            return measured;
          });
        ticks = fitLabels(scale.width);
        // Native linear offsets reserve half a tick slot at either edge.
        // Refit when removing labels enlarges that slot, until these labels
        // also fit the remaining observation span.
        if (hasBars) {
          let count = ticks.length;
          while (count > 1) {
            ticks = fitLabels(scale.width * (count - 1) / count);
            if (ticks.length >= count) break;
            count = ticks.length;
          }
        }
        if (layout === "panels") fittedTicks.set(scale.width, ticks);
      }
      ctx.restore();
      setTicks(scale, ticks);
    };
    // Equal explicit limits leave a zero range in Chart.js. Only this
    // degenerate case gets a small range, placing its point in the middle.
    const padding = config.x.type === "date" ? 30_000 : Math.max(1, Math.abs(result.firstX) * Number.EPSILON * 4);
    const min = result.firstX === result.lastX ? Math.max(-Number.MAX_VALUE, result.firstX - padding) : result.firstX;
    const max = result.firstX === result.lastX ? Math.min(Number.MAX_VALUE, result.lastX + padding) : result.lastX;
    const references = referenceDatasets(result, indices, axes, colors.color);
    const configuration: ChartConfiguration<Mark, Point[]> = {
      type: "line",
      plugins: [chartNotes],
      data: { datasets: [...seriesDatasets(result, indices, axes, palette, ranges), ...references] },
      options: {
        animation: false,
        responsive: true,
        maintainAspectRatio: false,
        parsing: false,
        color: colors.color,
        font,
        interaction: { mode: "nearest", axis: "x", intersect: false },
        scales: {
          ...(references.length > 0 && !hasBars ? { referenceX: {
            type: "linear" as const, axis: "x" as const, display: false, min: 0, max: 1,
          } } : {}),
          x: {
            type: "linear",
            min, max,
            // Native linear-scale offsets reserve whole slots for edge bars,
            // including a lone observation, without changing stored x values.
            ...(hasBars ? { offset: true } : {}),
            title: { display: config.x.type === "number", text: config.x.label || config.x.field, color: colors.color, font },
            // Reserve both endpoints even if crowding will omit one, so
            // the fitted selection cannot introduce an unpadded end label.
            afterBuildTicks: scale => setTicks(scale, endpoints ?? observationEndpoints(xValues, config.x.type)),
            afterFit: selectTicks,
            ticks: {
              color: colors.color, font,
              autoSkip: false, minRotation: 0, maxRotation: 0,
              callback: value => xLabels.get(Number(value)),
            },
            grid: { display: false },
            border: { display: false },
          },
          y: {
            type: "linear",
            ...valueScaleRange(leftRange, layout === "panels" || references.some(series => series.yAxisID === "y"), barsOnAxis("y")),
            ...(layout === "panels" ? {
              afterFit: (scale: Scale) => { scale.width = Math.min(panelAxisWidth, scale.maxWidth); },
            } : {}),
            ticks: { color: axisTickColor("y"), font, maxTicksLimit: layout === "panels" ? 3 : 6,
              callback: (value, _index, ticks) => formatChartTick(Number(value), layout === "panels" ? panelUnit(indices[0] ?? 0) : axes.leftUnit, ticks) },
            grid: { color: colors.borderTopColor },
            border: { display: false },
          },
          ...(layout === "overlay" && axes.rightUnit !== undefined ? { yRight: {
            type: "linear" as const, position: "right" as const,
            ...valueScaleRange(rightRange, references.some(series => series.yAxisID === "yRight"), barsOnAxis("yRight")),
            ticks: { color: axisTickColor("yRight"), font, maxTicksLimit: 6, callback: (value: string | number, _index: number, ticks: { value: number }[]) => formatChartTick(Number(value), axes.rightUnit ?? "", ticks) },
            grid: { drawOnChartArea: false },
            border: { display: false },
          } } : {}),
        },
        plugins: {
          ...(noteRoom === undefined ? {} : { "chart-point-notes": noteRoom }),
          legend: { display: layout === "overlay", position: "bottom", align: "start", labels: {
            color: colors.color, font, usePointStyle: true, pointStyle: "line", boxWidth: 20, boxHeight: 8,
            filter: item => (item.datasetIndex ?? 0) < indices.length,
            ...(hasBars ? {
              generateLabels: chart => Chart.defaults.plugins.legend.labels.generateLabels(chart).map(item => ({
                ...item, pointStyle: chart.data.datasets[item.datasetIndex ?? 0]?.type === "bar" ? "rect" : "line",
              })),
              sort: (a, b) => (a.datasetIndex ?? 0) - (b.datasetIndex ?? 0),
            } : {}),
          } },
          tooltip: { titleFont: font, bodyFont: font, footerFont: font,
            ...(hasBars ? { displayColors: false } : {}),
            filter: (item, index) => item.datasetIndex < indices.length && (!hasBars || index === 0), callbacks: {
            title: items => items[0]?.parsed.x == null ? "" : formatChartX(items[0].parsed.x, config.x.type),
            label: item => {
              // Grouped bars have different pixel centers. Keep native nearest-x
              // selection and format the chosen observation's complete values.
              if (hasBars) return indices.flatMap(index => result.series[index]?.points.flatMap(point =>
                point.x === item.parsed.x && point.y !== null
                  ? [`${result.series[index]?.label}: ${formatValue(index, point.y)}`] : []) ?? []);
              const index = indices[item.datasetIndex] ?? 0;
              const series = config.y[index];
              return item.parsed.y === null ? "" : `${series?.label ?? series?.field ?? ""}: ${formatValue(index, item.parsed.y)}`;
            },
            afterBody(items) {
              // known limit: unusually long notes can exceed compact canvas tooltips; revisit when users encounter clipped note text.
              const ctx = this.chart.ctx;
              ctx.save();
              ctx.font = toFont(font).string;
              const notes = indices.flatMap((index, datasetIndex) => this.chart.isDatasetVisible(datasetIndex) ? result.series[index]?.points.flatMap(point =>
                point.note && items.some(item => item.parsed.x === point.x && (hasBars || indices[item.datasetIndex] === index))
                  ? chartTooltipLines(point.note, Math.max(40, this.chart.width - 32), text => ctx.measureText(text).width) : []) ?? [] : []);
              ctx.restore();
              return notes;
            },
          } },
        },
      },
    };
    return configuration;
  };
  return { configurationFor, formatValue, panelAxisWidth };
}

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: Its length is the node view it returns, which states the exception.
export function chartBlockView(ydoc: Y.Doc | null): NodeViewRenderer {
  // biome-ignore lint/complexity/noExcessiveLinesPerFunction: One closure owns the chart instances, data snapshot and chrome that draw, update and destroy share.
  return ({ node, editor, getPos }: NodeViewRendererProps): NodeView => {
    let current: PMNode = node;
    let instances: Chart<Mark, Point[]>[] = [];
    let drawnLayout: "overlay" | "panels" | "scatter" | "bar" | "dot" | null = null;
    let seriesPanels: { header: HTMLElement; canvas: HTMLCanvasElement }[] = [];
    let destroyed = false;
    let dirty = true;
    let snapshot: DocData | null = null;
    let tableSource = false;
    let prepared: ChartView | null = null;
    const dom = chartChrome.root();
    const contentDOM = chartChrome.content();
    const panel = document.createElement("div");
    panel.className = "ub-chart-panel";
    panel.contentEditable = "false";
    const header = blockCaption("Chart");
    const title = document.createElement("span");
    title.className = "ub-chart-title";
    header.label.append(title);
    // Read-only readers open the source too, to inspect the mapping.
    const open = openSource(editor, getPos);
    const openButton = sourceButton("Open chart source", open);
    openButton.className = "ub-chart-open";
    const screen = document.createElement("div");
    screen.className = "ub-chart-screen";
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "ub-chart-resize";
    handle.setAttribute("aria-label", "Resize chart");
    handle.tabIndex = -1;
    handle.hidden = true;
    handle.addEventListener("mousedown", event => event.preventDefault());
    const canvas = document.createElement("canvas");
    canvas.setAttribute("role", "img");
    const description = document.createElement("p");
    description.className = "ub-chart-description ub-sr-only";
    description.id = `chart-description-${crypto.randomUUID()}`;
    canvas.setAttribute("aria-describedby", description.id);
    screen.append(canvas, handle);
    const table = dataTableView();
    table.element.hidden = true;
    const scatter = scatterView(canvas);
    const bar = barView(canvas);
    const dot = dotView(canvas);
    const message = document.createElement("p");
    message.className = "ub-chart-message";
    const diagnostics = document.createElement("p");
    diagnostics.className = "ub-chart-diagnostics";
    const notice = document.createElement("p");
    notice.className = "ub-chart-notice";
    const footer = document.createElement("div");
    footer.className = "ub-chart-footer";
    footer.contentEditable = "false";
    footer.hidden = true;
    // Resolve CSS light-dark tokens as actual canvas colors, not raw variables.
    const probe = document.createElement("span");
    probe.className = "ub-chart-probe";
    probe.setAttribute("aria-hidden", "true");
    panel.append(screen, scatter.element, bar.element, dot.element, table.element, description, message, diagnostics, notice, probe);
    const copy = copyButton(() => current.textContent);
    header.actions.append(copy.element, openButton);
    const fields = chartHeightField(saveHeight);
    dom.append(header.row, panel, footer, fields.element, contentDOM);
    const coarse = typeof matchMedia === "function" ? matchMedia("(pointer: coarse)") : null;
    const storedConfig = () => {
      const type = chartViewType(current.textContent);
      const parsed = type === "dot" ? parseDotConfig(current.textContent) : type === "bar" ? parseBarConfig(current.textContent) : type === "scatter"
        ? parseScatterConfig(current.textContent) : parseChartConfig(current.textContent);
      return parsed.ok ? parsed.config : null;
    };
    const showHeight = (height: number | undefined): void => {
      screen.classList.toggle("ub-chart-sized", height !== undefined);
      if (height === undefined) screen.style.removeProperty("--chart-height");
      else screen.style.setProperty("--chart-height", `${height}px`);
    };
    const restoreHeight = (): void => showHeight(storedConfig()?.height ??
      (prepared?.type === "dot" && prepared.projection.status === "ready" ? dotDefaultHeight(prepared.projection)
        : prepared?.type === "bar" && prepared.projection.status === "ready" ? barDefaultHeight(prepared.projection) : undefined));
    const resize = blockResize(handle, {
      min: CHART_MIN_HEIGHT, max: CHART_MAX_HEIGHT,
      height: () => storedConfig()?.height ?? (drawnLayout === "panels" ? 150 : screen.getBoundingClientRect().height),
      show: showHeight, restore: restoreHeight, commit: saveHeight,
      rows: () => Math.max(1, new Set(seriesPanels.map(target => target.header.getBoundingClientRect().top)).size),
    });
    const syncControls = (): void => {
      const config = storedConfig();
      const enabled = editor.isEditable && panel.dataset.state === "ready" && !tableSource && config !== null;
      handle.hidden = !enabled || coarse?.matches === true;
      resize.setDisabled(handle.hidden);
      fields.element.hidden = !enabled;
      fields.update(config?.height);
      if (!resize.isDragging()) restoreHeight();
    };
    function saveHeight(height: number | undefined): void {
      if (!editor.isEditable || panel.dataset.state !== "ready" || tableSource) return;
      const at = getPos();
      if (at === undefined) return;
      const { state } = editor;
      const node = state.doc.nodeAt(at);
      if (node?.type !== current.type || node.attrs.id !== current.attrs.id) return;
      const edits = chartHeightEdits(node.textContent, height);
      if (edits === null || edits.length === 0) return;
      const transaction = state.tr;
      for (const edit of edits) {
        const from = at + 1 + edit.from;
        const to = at + 1 + edit.to;
        // A new member must not inherit an adjacent comment or the caret's
        // stored marks. Replaced values retain their own source marks.
        const marks = from === to ? [] : transaction.doc.resolve(from).marksAcross(transaction.doc.resolve(to)) ?? [];
        if (edit.text === "") transaction.delete(from, to);
        else transaction.replaceWith(from, to, state.schema.text(edit.text, marks));
      }
      endUndoCapture(state);
      editor.view.dispatch(transaction);
      endUndoCapture(editor.state);
    }
    // Noneditable fields must not leave WebKit's native selection in the source.
    fields.element.addEventListener("focusin", () => dom.ownerDocument.getSelection()?.removeAllRanges());

    const releaseChart = (): void => {
      scatter.clear();
      bar.clear();
      dot.clear();
      for (const instance of instances) instance.destroy();
      instances = [];
      drawnLayout = null;
      seriesPanels = [];
      screen.replaceChildren(canvas, handle);
      screen.classList.remove("ub-chart-panels");
      screen.removeAttribute("role");
      screen.removeAttribute("aria-label");
      screen.removeAttribute("aria-describedby");
    };
    const text = (element: HTMLElement, value: string): void => {
      element.textContent = value;
      element.hidden = value === "";
    };
    const drawCategories = (view: Extract<ChartView, { type: "bar" | "dot" }>): boolean => {
      const result = view.projection;
      if (result.status !== "ready") return false;
      table.clear();
      if (drawnLayout !== view.type) { releaseChart(); drawnLayout = view.type; }
      text(diagnostics, projectionDiagnostics(view));
      text(title, result.config.title ?? "");
      text(message, "");
      text(notice, result.notice ?? "");
      screen.hidden = false;
      const dark = document.documentElement.dataset.theme === "dark" ||
        (document.documentElement.dataset.theme !== "light" && appearance?.matches === true);
      const colors = getComputedStyle(probe), palette = dark ? DARK : LIGHT;
      if (view.type === "dot" && view.projection.status === "ready") {
        if (!resize.isDragging()) showHeight(result.config.height ?? dotDefaultHeight(view.projection));
        dot.render(view.projection, colors, palette);
      } else if (view.type === "bar" && view.projection.status === "ready") {
        if (!resize.isDragging()) showHeight(result.config.height ?? barDefaultHeight(view.projection));
        bar.render(view.projection, colors, palette);
      }
      description.textContent = chartAccessibleDescription(result);
      return true;
    };

    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: One pass sets every chrome element for each projection state, so no state keeps another's output.
    const draw = (data: DocData | null, readError: unknown, dataRev: string): void => {
      if (destroyed) return;
      let succeeded = false;
      try {
        if (dirty || prepared === null || snapshot !== data) {
          tableSource = chartViewType(current.textContent) === "table";
        }
        const view = chartViewType(current.textContent);
        if (dom.dataset.view !== view) dom.dataset.view = view;
        // Reserve the actions beside the footnote, outside the table and its
        // scrolling area. Source mode keeps copy available in this chrome.
        if (tableSource && notice.parentNode !== footer) {
          footer.append(notice, openButton, copy.element, diagnostics);
        } else if (!tableSource && notice.parentNode !== panel) {
          header.actions.append(copy.element, openButton);
          panel.append(diagnostics, notice, probe);
        }
        header.row.hidden = tableSource;
        footer.hidden = !tableSource;
        openButton.setAttribute("aria-label", tableSource ? "Open table source" : "Open chart source");
        if (readError !== undefined) throw readError;
        if (dirty || prepared === null || snapshot !== data) {
          prepared = prepareChartView(current.textContent, data);
          snapshot = data;
          dirty = false;
        }
        const result = prepared.projection;
        const filtered = "config" in result && result.config.filter !== undefined;
        notice.classList.toggle("ub-chart-limit-notice", (result.status === "ready" || ((filtered || prepared.type === "bar" || prepared.type === "dot") && result.status === "no-records")) &&
          (filtered || ("limit" in result.config && result.config.limit !== undefined && result.config.limit <= CHART_RECORD_LIMIT)));
        panel.dataset.state = result.status;
        if (result.status !== "ready") {
          table.clear();
          text(diagnostics, projectionDiagnostics(prepared));
          releaseChart();
          screen.hidden = true;
          description.textContent = "";
          text(title, "");
          text(message, result.message);
          const count = (filtered || prepared.type === "bar" || prepared.type === "dot") && "notice" in result ? result.notice ?? "" : "";
          text(notice, tableSource && count ? `Generated from document data · read-only · ${count}` : count);
          return;
        }
        if ("rows" in result && "series" in result) {
          if (prepared.type === "dot" || prepared.type === "bar") succeeded = drawCategories(prepared);
          return;
        }
        if ("rows" in result) {
          releaseChart();
          screen.hidden = true;
          description.textContent = "";
          text(title, "");
          text(message, "");
          text(notice, `Generated from document data · read-only${result.notice ? ` · ${result.notice}` : ""}`);
          text(diagnostics, tableDiagnosticsText(result));
          table.render(result);
          succeeded = true;
          return;
        }
        if ("points" in result) {
          table.clear();
          if (drawnLayout !== "scatter") { releaseChart(); drawnLayout = "scatter"; }
          text(diagnostics, scatterDiagnosticsText(result));
          text(title, result.config.title ?? "");
          text(message, "");
          text(notice, result.notice ?? "");
          screen.hidden = false;
          if (!resize.isDragging()) showHeight(result.config.height);
          const dark = document.documentElement.dataset.theme === "dark" ||
            (document.documentElement.dataset.theme !== "light" && appearance?.matches === true);
          scatter.render(result, getComputedStyle(probe), dark ? DARK : LIGHT);
          description.textContent = `${result.plottedCount} plotted records. Select a point to read its label, values and details.`;
          succeeded = true;
          return;
        }
        table.clear();
        text(diagnostics, chartDiagnosticsText(result));
        const { config } = result;
        text(title, config.title ?? "");
        text(message, "");
        text(notice, result.notice ?? "");
        screen.hidden = false;
        const layout = config.layout === "panels" ? "panels" : "overlay";
        if (drawnLayout !== layout || (layout === "panels" && seriesPanels.length !== result.series.length)) {
          releaseChart();
          drawnLayout = layout;
          if (layout === "panels") {
            screen.replaceChildren();
            screen.classList.add("ub-chart-panels");
            screen.setAttribute("role", "img");
            screen.setAttribute("aria-describedby", description.id);
            seriesPanels = result.series.map(() => {
              const element = document.createElement("div");
              element.className = "ub-chart-series-panel";
              const header = document.createElement("p");
              header.className = "ub-chart-series-header";
              const plot = document.createElement("div");
              plot.className = "ub-chart-series-plot";
              const seriesCanvas = document.createElement("canvas");
              seriesCanvas.setAttribute("aria-hidden", "true");
              plot.append(seriesCanvas);
              element.append(header, plot);
              screen.append(element);
              return { header, canvas: seriesCanvas };
            });
            screen.append(handle);
          }
        }
        if (!resize.isDragging()) showHeight(config.height);
        (layout === "panels" ? screen : canvas).setAttribute("aria-label", chartAccessibleName(config));
        const colors = getComputedStyle(probe);
        const dark = document.documentElement.dataset.theme === "dark" ||
          (document.documentElement.dataset.theme !== "light" && appearance?.matches === true);
        const palette = dark ? DARK : LIGHT;
        const { configurationFor, formatValue, panelAxisWidth } = lineConfigurations(result, colors, palette, canvas);
        // Chart.js gives a value axis at most half of its panel's width.
        screen.style.setProperty("--chart-panel-min-width", `${Math.ceil(panelAxisWidth * 2)}px`);
        seriesPanels.forEach((target, index) => {
          const series = result.series[index];
          const latest = series?.points.findLast(point => point.y !== null)?.y;
          const label = document.createElement("span");
          label.textContent = series?.label ?? "";
          const value = document.createElement("strong");
          value.textContent = latest === undefined || latest === null ? "no plotted value" : formatValue(index, latest);
          target.header.replaceChildren(label, value);
          target.header.style.color = palette[index] ?? "";
        });
        const groups = layout === "panels" ? result.series.map((_, index) => [index]) : [result.series.map((_, index) => index)];
        groups.forEach((indices, index) => {
          const target = seriesPanels[index];
          const configuration = configurationFor(indices);
          const instance = instances[index];
          if (instance === undefined) instances[index] = new Chart(target?.canvas ?? canvas, configuration);
          else {
            instance.data = configuration.data;
            instance.options = configuration.options ?? {};
            instance.update("none");
          }
        });
        // Updated after the synchronous canvas draw, without a live region.
        description.textContent = chartAccessibleDescription(result);
        succeeded = true;
      } catch (error) {
        releaseChart();
        screen.hidden = true;
        table.clear();
        description.textContent = "";
        if (tableSource) text(notice, "");
        panel.dataset.state = "collection-unusable";
        text(message, `Chart unavailable: ${error instanceof Error ? error.message : "Rendering failed"}`);
      } finally {
        syncControls();
        recordDraw(dom, { type: "chart", text: current.textContent }, dataRev, succeeded);
      }
    };
    const binding = bindDocView(ydoc, draw);
    const schedule = (): void => { if (!destroyed) binding.schedule(); };
    const appearance = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
    appearance?.addEventListener("change", schedule);
    const theme = new MutationObserver(schedule);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    // Canvas does not repaint when the editor's self-hosted font finishes.
    // Reuse the shared frame and snapshot; a removed view schedules nothing.
    void document.fonts?.ready.then(schedule);

    const openDrawing = (event: MouseEvent): void => {
      if (event.target === handle) return;
      if (drawnLayout === "scatter" && scatter.selectAt(event)) { event.preventDefault(); return; }
      if (drawnLayout === "bar" && bar.selectAt(event)) { event.preventDefault(); return; }
      if (drawnLayout === "dot" && dot.selectAt(event)) { event.preventDefault(); return; }
      const chart = coarse?.matches === true ? instances.find(instance => instance.canvas === event.target) : undefined;
      if (chart?.getElementsAtEventForMode(event, "nearest", { axis: "x", intersect: false }, false).some(active =>
        chart.data.datasets[active.datasetIndex]?.data[active.index]?.note)) {
        // Keep the native touch tooltip visible instead of opening its source.
        event.preventDefault();
        return;
      }
      open(event);
    };
    screen.addEventListener("mousedown", openDrawing);
    coarse?.addEventListener("change", syncControls);
    editor.on("transaction", syncControls);
    editor.on("update", syncControls);
    const syncChrome = (): void => {
      chartChrome.sync(current, dom);
      dom.setAttribute("data-annotated", String(carriesComment(current)));
      syncControls();
    };
    syncChrome();
    schedule();
    return {
      dom, contentDOM,
      update(updated: PMNode): boolean {
        if (updated.type !== current.type || contentDOM.parentNode !== dom) return false;
        if (updated.textContent !== current.textContent) {
          dirty = true;
          table.resetSort();
          scatter.reset();
          bar.reset();
          dot.reset();
        }
        current = updated;
        syncChrome();
        // Source visibility follows ProseMirror decorations. Caret moves and
        // annotation changes do not alter the chart's data or appearance.
        if (dirty) schedule();
        return true;
      },
      // The derived root presentation is chrome too, never content to reparse.
      ...chromeFilters(dom, [header.row, panel, footer, fields.element], ["data-view", ...DRAW_ATTRIBUTES]),
      destroy: () => {
        destroyed = true;
        binding.destroy();
        resize.destroy();
        fields.destroy();
        releaseChart();
        scatter.destroy();
        bar.destroy();
        dot.destroy();
        theme.disconnect();
        appearance?.removeEventListener("change", schedule);
        screen.removeEventListener("mousedown", openDrawing);
        coarse?.removeEventListener("change", syncControls);
        editor.off("transaction", syncControls);
        editor.off("update", syncControls);
      },
    };
  };
}

export const ChartBlocks = Extension.create({
  name: "uberblickChartBlocks",
  addProseMirrorPlugins() { return [sourceEditingPlugin("chart", "ub-chart-editing")]; },
});
