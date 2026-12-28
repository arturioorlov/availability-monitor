/**
 * Chart kit (Recharts wrappers + HTML charts). Every chart:
 *  - takes `ariaLabel`; units go in `unit`; Russian tooltips; theme-aware colours via useChartTheme();
 *  - handles sparse data itself (DataSparseNotice / EmptyState) — never renders a broken empty plot;
 *  - colours by ENTITY: pass DISTRICT_SLOT[key] / OPERATOR_SLOT[key] from src/lib/colors.ts, never an index.
 */
export { AreaTimeSeries, type AreaTimeSeriesProps, type TimeRow, type TimeSeriesDef } from './AreaTimeSeries'
export { BarList, type BarListItem, type BarListProps } from './BarList'
export { DotPlot, type DotPlotProps } from './DotPlot'
export { GroupedBars, type BarRow, type BarSeriesDef, type GroupedBarsProps } from './GroupedBars'
export {
  ChartFrame,
  ChartLegend,
  ChartTooltipBox,
  LegendSwatch,
  niceCeil,
  niceScale,
  tightScale,
  timeTicks,
  type LegendItem,
  type TooltipRow,
} from './parts'
export { ScatterPriceSize, type ScatterDatum, type ScatterPriceSizeProps } from './ScatterPriceSize'
export { Sparkline, type SparklineProps } from './Sparkline'
export { StepHistory, type StepHistoryProps, type StepPoint } from './StepHistory'
export { distinctStepValues, observationStepPoints, type ObservationLike, type StepPointsOptions } from './step-gaps'
export { resolveColor, useChartTheme, type ChartColor, type ChartTheme } from './theme'
