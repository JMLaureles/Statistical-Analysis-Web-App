import { Fragment, useMemo, useState } from 'react'
import { useAppStore } from '../../store'
import {
  analysisRegistry,
  calculateCorrelationTrendline,
  CORRELATION_ANALYSIS_ID,
  CORRELATION_METHODS,
  CATEGORICAL_ANALYSIS_IDS,
  DEFAULT_DESCRIPTIVE_PERCENTILES,
  DESCRIPTIVE_STATISTICS_ID,
  descriptiveStatisticsAnalysis,
  getCompleteCaseRowIndices,
  GROUP_COMPARISON_IDS,
  LINEAR_REGRESSION_ID,
  NONPARAMETRIC_GROUP_COMPARISON_IDS,
} from '../../analysis'
import type {
  AnalysisResult,
  AnalysisParameterValue,
  AnalysisTableValue,
  AnalysisDiagnosticData,
  CorrelationMethod,
  CorrelationTrendline,
} from '../../analysis'
import { CorrelationPlot } from './CorrelationPlot'
import { DescriptiveStatisticsPlot } from './DescriptiveStatisticsPlot'
import { RegressionDiagnosticsPlot } from './RegressionDiagnosticsPlot'
import { GroupComparisonPlot } from './GroupComparisonPlot'
import type { ComparisonPlotGroup } from './GroupComparisonPlot'
import { CategoricalPlot } from './CategoricalPlot'

const availableAnalyses = analysisRegistry.list()
const analysisOptions = availableAnalyses.length > 0
  ? availableAnalyses
  : [descriptiveStatisticsAnalysis]
const defaultPercentiles = DEFAULT_DESCRIPTIVE_PERCENTILES.join(', ')

interface CompletedAnalysis {
  datasetIdentity: object
  analysisId: string
  variablesKey: string
  parametersKey: string
  result: AnalysisResult
}

interface CorrelationPlotValues {
  xValues: number[]
  yValues: number[]
}

function formatValue(value: AnalysisTableValue): string {
  if (value === null) return 'Not defined'
  if (typeof value === 'number') {
    if (Number.isInteger(value)) return value.toLocaleString()
    return new Intl.NumberFormat(undefined, { maximumSignificantDigits: 8 }).format(value)
  }
  return String(value)
}

function formatPValue(value: number): string {
  if (value === 0) return '0'
  if (value < 0.000001) return value.toExponential(3)
  return formatValue(value)
}

function formatTestStatistic(value: number | null, limit?: 'positive-infinity' | 'negative-infinity'): string {
  if (limit === 'positive-infinity') return '+∞'
  if (limit === 'negative-infinity') return '−∞'
  return value === null ? 'Not defined' : formatValue(value)
}

function isCorrelationMethod(value: string): value is CorrelationMethod {
  return CORRELATION_METHODS.some((method) => method === value)
}

function describeCorrelation(coefficient: number, method: CorrelationMethod): string {
  const magnitude = Math.abs(coefficient)
  const strength = magnitude < 0.1
    ? 'negligible'
    : magnitude < 0.3
      ? 'weak'
      : magnitude < 0.5
        ? 'moderate'
        : magnitude < 0.7
          ? 'strong'
          : 'very strong'
  const direction = coefficient < 0 ? 'negative' : coefficient > 0 ? 'positive' : ''
  const relationship = method === 'pearson' ? 'linear' : 'monotonic'
  if (magnitude < 0.1) {
    return `This is a negligible ${relationship} association by a common descriptive guide.`
  }
  return `This is a ${strength} ${direction} ${relationship} association by a common descriptive guide.`
}

function ResultsTable({ title, table, maxRows, maxColumns }: {
  title: string
  table: NonNullable<AnalysisResult['tables']>[number]
  maxRows?: number
  maxColumns?: number
}) {
  const columns = maxColumns === undefined ? table.columns : table.columns.slice(0, maxColumns)
  const rows = maxRows === undefined ? table.rows : table.rows.slice(0, maxRows)
  return (
    <div className="regression-table-section">
      <h4>{title}</h4>
      <table className="analysis-results-table">
        <thead>
          <tr>{columns.map((column) => <th key={column.key}>{column.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={`${title}-${rowIndex}`}>
              {columns.map((column) => (
                <td key={column.key}>{formatValue(row[column.key] ?? null)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {(rows.length < table.rows.length || columns.length < table.columns.length) && (
        <p className="categorical-table-note">
          Showing {rows.length} of {table.rows.length} rows and {columns.length} of {table.columns.length} columns. Calculations include every category.
        </p>
      )}
    </div>
  )
}

export function StatisticalAnalysisWorkspace() {
  const dataset = useAppStore((state) => state.dataset)
  const [analysisId, setAnalysisId] = useState(descriptiveStatisticsAnalysis.id)
  const [variable, setVariable] = useState('')
  const [xVariable, setXVariable] = useState('')
  const [yVariable, setYVariable] = useState('')
  const [dependentVariable, setDependentVariable] = useState('')
  const [predictorVariables, setPredictorVariables] = useState<string[]>([])
  const [groupValue, setGroupValue] = useState('')
  const [groupingVariable, setGroupingVariable] = useState('')
  const [firstMeasurement, setFirstMeasurement] = useState('')
  const [secondMeasurement, setSecondMeasurement] = useState('')
  const [categoricalVariable, setCategoricalVariable] = useState('')
  const [contingencyRowVariable, setContingencyRowVariable] = useState('')
  const [contingencyColumnVariable, setContingencyColumnVariable] = useState('')
  const [expectedDistribution, setExpectedDistribution] = useState('')
  const [equalProportions, setEqualProportions] = useState(false)
  const [percentiles, setPercentiles] = useState(defaultPercentiles)
  const [correlationMethod, setCorrelationMethod] = useState<CorrelationMethod>('pearson')
  const [showTrendline, setShowTrendline] = useState(false)
  const [visualization, setVisualization] = useState<'histogram' | 'box-plot'>('histogram')
  const [regressionVisualization, setRegressionVisualization] = useState('fitted-line')
  const [completedAnalysis, setCompletedAnalysis] = useState<CompletedAnalysis | null>(null)
  const [error, setError] = useState('')
  const datasetIdentity = useMemo(() => ({ name: dataset?.name }), [dataset])

  const numericVariables = useMemo(
    () => dataset?.variables.filter((item) => item.type === 'number') ?? [],
    [dataset],
  )
  const categoryVariables = useMemo(
    () => dataset?.variables.filter((item) => item.type === 'category' || item.type === 'text') ?? [],
    [dataset],
  )
  const selectedVariable = numericVariables.some((item) => item.name === variable)
    ? variable
    : numericVariables[0]?.name ?? ''
  const selectedXVariable = numericVariables.some((item) => item.name === xVariable)
    ? xVariable
    : numericVariables[0]?.name ?? ''
  const selectedYVariable = numericVariables.some((item) => item.name === yVariable && item.name !== selectedXVariable)
    ? yVariable
    : numericVariables.find((item) => item.name !== selectedXVariable)?.name ?? ''
  const selectedDependentVariable = numericVariables.some((item) => item.name === dependentVariable)
    ? dependentVariable
    : numericVariables[0]?.name ?? ''
  const selectedGroupValue = numericVariables.some((item) => item.name === groupValue)
    ? groupValue
    : numericVariables[0]?.name ?? ''
  const selectedGroupingVariable = categoryVariables.some((item) => item.name === groupingVariable)
    ? groupingVariable
    : categoryVariables[0]?.name ?? ''
  const selectedFirstMeasurement = numericVariables.some((item) => item.name === firstMeasurement)
    ? firstMeasurement
    : numericVariables[0]?.name ?? ''
  const selectedSecondMeasurement = numericVariables.some((item) => item.name === secondMeasurement && item.name !== selectedFirstMeasurement)
    ? secondMeasurement
    : numericVariables.find((item) => item.name !== selectedFirstMeasurement)?.name ?? ''
  const selectedCategoricalVariable = categoryVariables.some((item) => item.name === categoricalVariable)
    ? categoricalVariable
    : categoryVariables[0]?.name ?? ''
  const selectedContingencyRowVariable = categoryVariables.some((item) => item.name === contingencyRowVariable)
    ? contingencyRowVariable
    : categoryVariables[0]?.name ?? ''
  const selectedContingencyColumnVariable = categoryVariables.some(
    (item) => item.name === contingencyColumnVariable && item.name !== selectedContingencyRowVariable,
  )
    ? contingencyColumnVariable
    : categoryVariables.find((item) => item.name !== selectedContingencyRowVariable)?.name ?? ''
  const selectedPredictorVariables = predictorVariables.filter(
    (name) => numericVariables.some((item) => item.name === name) && name !== selectedDependentVariable,
  )
  const effectivePredictorVariables = selectedPredictorVariables.length > 0
    ? selectedPredictorVariables
    : [numericVariables.find((item) => item.name !== selectedDependentVariable)?.name ?? ''].filter(Boolean)
  const currentAnalysis = analysisOptions.find((item) => item.id === analysisId) ?? analysisOptions[0]
  const isCorrelationAnalysis = currentAnalysis.id === CORRELATION_ANALYSIS_ID
  const isRegressionAnalysis = currentAnalysis.id === LINEAR_REGRESSION_ID
  const isNonparametricAnalysis = Object.values(NONPARAMETRIC_GROUP_COMPARISON_IDS)
    .some((id) => id === currentAnalysis.id)
  const isGroupComparisonAnalysis = Object.values(GROUP_COMPARISON_IDS).some((id) => id === currentAnalysis.id)
    || isNonparametricAnalysis
  const isCategoricalAnalysis = currentAnalysis.category === 'categorical'
  const isGoodnessOfFitAnalysis = currentAnalysis.id === CATEGORICAL_ANALYSIS_IDS.goodnessOfFit
  const isFisherExactAnalysis = currentAnalysis.id === CATEGORICAL_ANALYSIS_IDS.fisherExact
  const isWilcoxonAnalysis = currentAnalysis.id === NONPARAMETRIC_GROUP_COMPARISON_IDS.wilcoxon
  const isKruskalWallisAnalysis = currentAnalysis.id === NONPARAMETRIC_GROUP_COMPARISON_IDS.kruskalWallis
  const isPairedComparison = currentAnalysis.id === GROUP_COMPARISON_IDS.pairedT || isWilcoxonAnalysis
  const selectedVariablesKey = isCorrelationAnalysis
    ? JSON.stringify({ x: selectedXVariable, y: selectedYVariable })
    : isRegressionAnalysis
      ? JSON.stringify({ dependent: selectedDependentVariable, predictors: effectivePredictorVariables })
      : isGroupComparisonAnalysis
        ? isPairedComparison
          ? JSON.stringify({ first: selectedFirstMeasurement, second: selectedSecondMeasurement })
          : JSON.stringify({ value: selectedGroupValue, group: selectedGroupingVariable })
        : isCategoricalAnalysis
          ? isGoodnessOfFitAnalysis
            ? JSON.stringify({ category: selectedCategoricalVariable })
            : JSON.stringify({ rows: selectedContingencyRowVariable, columns: selectedContingencyColumnVariable })
          : JSON.stringify({ value: selectedVariable })
  const selectedParametersKey = isCorrelationAnalysis
    ? JSON.stringify({ method: correlationMethod })
    : isRegressionAnalysis
      ? '{}'
      : isGroupComparisonAnalysis
        ? '{}'
        : isCategoricalAnalysis
          ? isGoodnessOfFitAnalysis
            ? JSON.stringify({ expectedDistribution, equalProportions })
            : '{}'
          : JSON.stringify({ percentiles })
  const currentResult = completedAnalysis
    && completedAnalysis.datasetIdentity === datasetIdentity
    && completedAnalysis.analysisId === currentAnalysis.id
    && completedAnalysis.variablesKey === selectedVariablesKey
    && completedAnalysis.parametersKey === selectedParametersKey
    ? completedAnalysis.result
    : null
  const summary = currentResult?.descriptiveSummaries?.[0]
  const resultTable = currentResult?.tables?.[0]
  const plotValues = useMemo(() => {
    if (!dataset || !summary) return []
    return getCompleteCaseRowIndices(dataset, [summary.variable]).map((rowIndex) => (
      dataset.rows[rowIndex][summary.variable] as number
    ))
  }, [dataset, summary])
  const correlationPlotValues = useMemo<CorrelationPlotValues>(() => {
    if (!dataset || !currentResult || !isCorrelationAnalysis) return { xValues: [], yValues: [] }
    const rowIndices = getCompleteCaseRowIndices(dataset, [selectedXVariable, selectedYVariable])
    const xValues: number[] = []
    const yValues: number[] = []
    for (const rowIndex of rowIndices) {
      const x = dataset.rows[rowIndex][selectedXVariable]
      const y = dataset.rows[rowIndex][selectedYVariable]
      if (typeof x === 'number' && Number.isFinite(x) && typeof y === 'number' && Number.isFinite(y)) {
        xValues.push(x)
        yValues.push(y)
      }
    }
    return { xValues, yValues }
  }, [currentResult, dataset, isCorrelationAnalysis, selectedXVariable, selectedYVariable])
  const trendline = useMemo<CorrelationTrendline | null>(() => {
    if (!showTrendline || !isCorrelationAnalysis || !currentResult) return null
    return calculateCorrelationTrendline(correlationPlotValues.xValues, correlationPlotValues.yValues)
  }, [correlationPlotValues, currentResult, isCorrelationAnalysis, showTrendline])
  const regressionDiagnostics = currentResult?.diagnostics ?? []
  const activeRegressionDiagnostic = regressionDiagnostics.some(({ id }) => id === regressionVisualization)
    ? regressionVisualization
    : regressionDiagnostics[0]?.id ?? ''
  const groupComparisonPlotData = useMemo<ComparisonPlotGroup[]>(() => {
    if (!dataset || !currentResult || !isGroupComparisonAnalysis) return []
    if (isPairedComparison) {
      const rowIndices = getCompleteCaseRowIndices(dataset, [selectedFirstMeasurement, selectedSecondMeasurement])
      const differences: number[] = []
      for (const rowIndex of rowIndices) {
        const row = dataset.rows[rowIndex]
        const first = row[selectedFirstMeasurement]
        const second = row[selectedSecondMeasurement]
        if (typeof first === 'number' && Number.isFinite(first)
          && typeof second === 'number' && Number.isFinite(second)) {
          differences.push(first - second)
        }
      }
      return [{ label: 'Paired differences', values: differences }]
    }

    const rowIndices = getCompleteCaseRowIndices(dataset, [selectedGroupValue, selectedGroupingVariable])
    const groups = new Map<string, { label: string; values: number[] }>()
    for (const rowIndex of rowIndices) {
      const row = dataset.rows[rowIndex]
      const category = row[selectedGroupingVariable]
      const key = `${typeof category}:${String(category)}`
      const label = String(category)
      const response = row[selectedGroupValue]
      if (typeof response !== 'number' || !Number.isFinite(response)) continue
      const existing = groups.get(key)
      if (existing) {
        existing.values.push(response)
      } else {
        groups.set(key, { label, values: [response] })
      }
    }
    return [...groups.values()]
  }, [
    currentResult,
    dataset,
    isGroupComparisonAnalysis,
    isPairedComparison,
    selectedFirstMeasurement,
    selectedGroupValue,
    selectedGroupingVariable,
    selectedSecondMeasurement,
  ])
  const groupComparisonPlotVariable = isPairedComparison
    ? `${selectedFirstMeasurement} − ${selectedSecondMeasurement}`
    : selectedGroupValue

  const runAnalysis = () => {
    if (!dataset) return
    const variables: Readonly<Record<string, readonly string[]>> = isCorrelationAnalysis
      ? { x: [selectedXVariable], y: [selectedYVariable] }
      : isRegressionAnalysis
        ? { dependent: [selectedDependentVariable], predictors: effectivePredictorVariables }
        : isGroupComparisonAnalysis
          ? isPairedComparison
            ? { first: [selectedFirstMeasurement], second: [selectedSecondMeasurement] }
            : { value: [selectedGroupValue], group: [selectedGroupingVariable] }
          : isCategoricalAnalysis
            ? isGoodnessOfFitAnalysis
              ? { category: [selectedCategoricalVariable] }
              : { rows: [selectedContingencyRowVariable], columns: [selectedContingencyColumnVariable] }
            : { value: [selectedVariable] }
    if (isCorrelationAnalysis
      ? !selectedXVariable || !selectedYVariable
      : isRegressionAnalysis
        ? !selectedDependentVariable || effectivePredictorVariables.length === 0
        : isGroupComparisonAnalysis
          ? isPairedComparison
            ? !selectedFirstMeasurement || !selectedSecondMeasurement
            : !selectedGroupValue || !selectedGroupingVariable
          : isCategoricalAnalysis
            ? isGoodnessOfFitAnalysis
              ? !selectedCategoricalVariable
              : !selectedContingencyRowVariable || !selectedContingencyColumnVariable
                || selectedContingencyRowVariable === selectedContingencyColumnVariable
            : !selectedVariable) return
    setError('')
    try {
      const parameters: Readonly<Record<string, AnalysisParameterValue>> = isCorrelationAnalysis
        ? { method: correlationMethod }
        : isRegressionAnalysis
          ? {}
          : isGroupComparisonAnalysis
            ? {}
            : isCategoricalAnalysis
              ? isGoodnessOfFitAnalysis
                ? { expectedDistribution, equalProportions }
                : {}
              : { percentiles }
      const result = analysisRegistry.execute(currentAnalysis.id, {
        dataset,
        variables,
        parameters,
      })
      setCompletedAnalysis({
        datasetIdentity,
        analysisId: currentAnalysis.id,
        variablesKey: selectedVariablesKey,
        parametersKey: selectedParametersKey,
        result,
      })
    } catch (analysisError) {
      setCompletedAnalysis(null)
      setError(analysisError instanceof Error ? analysisError.message : 'The analysis could not be completed.')
    }
  }

  if (!dataset) {
    return (
      <main className="workspace empty-workspace statistical-analysis-workspace">
        <section className="empty-state">
          <div className="empty-icon">ƒx</div>
          <h1>Statistical Analysis</h1>
          <p>Import a dataset or create a spreadsheet to analyze numerical or categorical variables.</p>
        </section>
      </main>
    )
  }

  const coefficient = currentResult?.estimates?.find(({ id }) => id === 'correlation-coefficient')?.value
  const testStatistic = currentResult?.testStatistic
  const sampleSize = currentResult?.sampleSizes?.[0]?.n
  const confidenceInterval = currentResult?.confidenceIntervals?.find(
    ({ estimateId }) => estimateId === 'correlation-coefficient',
  )

  return (
    <main className="workspace statistical-analysis-workspace">
      <header className="analysis-header">
        <div>
          <h2>Statistical Analysis</h2>
          <span>{dataset.name} · {dataset.rows.length.toLocaleString()} observations</span>
        </div>
      </header>

      <section className="analysis-controls" aria-label="Analysis options">
        <label>
          Analysis method
          <select value={currentAnalysis.id} onChange={(event) => {
            setAnalysisId(event.currentTarget.value)
            setError('')
          }}>
            {analysisOptions.map((option) => (
              <option value={option.id} key={option.id}>{option.name}</option>
            ))}
          </select>
        </label>
        {isCorrelationAnalysis ? (
          <>
            <label>
              X variable
              <select value={selectedXVariable} onChange={(event) => {
                setXVariable(event.currentTarget.value)
                setError('')
              }} disabled={numericVariables.length === 0}>
                {numericVariables.length === 0 && <option value="">No numerical variables</option>}
                {numericVariables.map((item) => (
                  <option value={item.name} key={item.name}>{item.name}</option>
                ))}
              </select>
            </label>
            <label>
              Y variable
              <select value={selectedYVariable} onChange={(event) => {
                setYVariable(event.currentTarget.value)
                setError('')
              }} disabled={numericVariables.length < 2}>
                {numericVariables.filter((item) => item.name !== selectedXVariable).length === 0
                  && <option value="">No other numerical variable</option>}
                {numericVariables.filter((item) => item.name !== selectedXVariable).map((item) => (
                  <option value={item.name} key={item.name}>{item.name}</option>
                ))}
              </select>
            </label>
            <label>
              Correlation method
              <select value={correlationMethod} onChange={(event) => {
                const method = event.currentTarget.value
                if (isCorrelationMethod(method)) setCorrelationMethod(method)
                setError('')
              }}>
                {CORRELATION_METHODS.map((method) => (
                  <option value={method} key={method}>{method === 'pearson' ? 'Pearson' : 'Spearman'}</option>
                ))}
              </select>
            </label>
          </>
        ) : isRegressionAnalysis ? (
          <>
            <label>
              Dependent variable (Y)
              <select value={selectedDependentVariable} onChange={(event) => {
                setDependentVariable(event.currentTarget.value)
                setError('')
              }} disabled={numericVariables.length === 0}>
                {numericVariables.length === 0 && <option value="">No numerical variables</option>}
                {numericVariables.map((item) => (
                  <option value={item.name} key={item.name}>{item.name}</option>
                ))}
              </select>
            </label>
            <label className="regression-predictor-select">
              Independent variable(s) (X)
              <select
                multiple
                size={Math.min(Math.max(numericVariables.length - 1, 2), 5)}
                value={effectivePredictorVariables}
                onChange={(event) => {
                  const selected = Array.from(event.currentTarget.selectedOptions, (option) => option.value)
                  if (selected.length > 0) setPredictorVariables(selected)
                  setError('')
                }}
                disabled={numericVariables.length < 2}
                aria-describedby="analysis-help-text"
              >
                {numericVariables.filter((item) => item.name !== selectedDependentVariable).map((item) => (
                  <option value={item.name} key={item.name}>{item.name}</option>
                ))}
              </select>
            </label>
          </>
        ) : isGroupComparisonAnalysis ? (
          isPairedComparison ? (
            <>
              <label>
                First measurement
                <select value={selectedFirstMeasurement} onChange={(event) => {
                  setFirstMeasurement(event.currentTarget.value)
                  setError('')
                }} disabled={numericVariables.length === 0}>
                  {numericVariables.length === 0 && <option value="">No numerical variables</option>}
                  {numericVariables.map((item) => (
                    <option value={item.name} key={item.name}>{item.name}</option>
                  ))}
                </select>
              </label>
              <label>
                Second measurement
                <select value={selectedSecondMeasurement} onChange={(event) => {
                  setSecondMeasurement(event.currentTarget.value)
                  setError('')
                }} disabled={numericVariables.length < 2}>
                  {numericVariables.filter((item) => item.name !== selectedFirstMeasurement).length === 0
                    && <option value="">No other numerical variable</option>}
                  {numericVariables.filter((item) => item.name !== selectedFirstMeasurement).map((item) => (
                    <option value={item.name} key={item.name}>{item.name}</option>
                  ))}
                </select>
              </label>
            </>
          ) : (
            <>
              <label>
                Numeric outcome
                <select value={selectedGroupValue} onChange={(event) => {
                  setGroupValue(event.currentTarget.value)
                  setError('')
                }} disabled={numericVariables.length === 0}>
                  {numericVariables.length === 0 && <option value="">No numerical variables</option>}
                  {numericVariables.map((item) => (
                    <option value={item.name} key={item.name}>{item.name}</option>
                  ))}
                </select>
              </label>
              <label>
                Grouping variable
                <select value={selectedGroupingVariable} onChange={(event) => {
                  setGroupingVariable(event.currentTarget.value)
                  setError('')
                }} disabled={categoryVariables.length === 0}>
                  {categoryVariables.length === 0 && <option value="">No categorical variables</option>}
                  {categoryVariables.map((item) => (
                    <option value={item.name} key={item.name}>{item.name}</option>
                  ))}
                </select>
              </label>
            </>
          )
        ) : isCategoricalAnalysis ? (
          isGoodnessOfFitAnalysis ? (
            <>
              <label>
                Categorical variable
                <select value={selectedCategoricalVariable} onChange={(event) => {
                  setCategoricalVariable(event.currentTarget.value)
                  setError('')
                }} disabled={categoryVariables.length === 0}>
                  {categoryVariables.length === 0 && <option value="">No categorical variables</option>}
                  {categoryVariables.map((item) => (
                    <option value={item.name} key={item.name}>{item.name}</option>
                  ))}
                </select>
              </label>
              <label className="categorical-equal-toggle">
                <span>Expected distribution</span>
                <span className="categorical-checkbox-label">
                  <input
                    type="checkbox"
                    checked={equalProportions}
                    onChange={(event) => {
                      setEqualProportions(event.currentTarget.checked)
                      setError('')
                    }}
                  />
                  Equal proportions across listed categories
                </span>
              </label>
              <label className="categorical-distribution-input">
                {equalProportions ? 'Expected categories (one per line)' : 'Expected proportions (category = probability per line)'}
                <textarea
                  value={expectedDistribution}
                  onChange={(event) => {
                    setExpectedDistribution(event.currentTarget.value)
                    setError('')
                  }}
                  placeholder={equalProportions ? 'Red\nBlue\nGreen' : 'Red = 0.5\nBlue = 0.3\nGreen = 0.2'}
                  rows={3}
                />
              </label>
            </>
          ) : (
            <>
              <label>
                Row category
                <select value={selectedContingencyRowVariable} onChange={(event) => {
                  setContingencyRowVariable(event.currentTarget.value)
                  setError('')
                }} disabled={categoryVariables.length === 0}>
                  {categoryVariables.length === 0 && <option value="">No categorical variables</option>}
                  {categoryVariables.map((item) => (
                    <option value={item.name} key={item.name}>{item.name}</option>
                  ))}
                </select>
              </label>
              <label>
                Column category
                <select value={selectedContingencyColumnVariable} onChange={(event) => {
                  setContingencyColumnVariable(event.currentTarget.value)
                  setError('')
                }} disabled={categoryVariables.length < 2}>
                  {categoryVariables.filter((item) => item.name !== selectedContingencyRowVariable).length === 0
                    && <option value="">No other categorical variables</option>}
                  {categoryVariables.filter((item) => item.name !== selectedContingencyRowVariable).map((item) => (
                    <option value={item.name} key={item.name}>{item.name}</option>
                  ))}
                </select>
              </label>
            </>
          )
        ) : (
          <>
            <label>
              Numerical variable
              <select value={selectedVariable} onChange={(event) => {
                setVariable(event.currentTarget.value)
                setError('')
              }} disabled={numericVariables.length === 0}>
                {numericVariables.length === 0 && <option value="">No numerical variables</option>}
                {numericVariables.map((item) => (
                  <option value={item.name} key={item.name}>{item.name}</option>
                ))}
              </select>
            </label>
            <label className="percentile-input">
              Percentiles (%)
              <input
                type="text"
                value={percentiles}
                onChange={(event) => {
                  setPercentiles(event.currentTarget.value)
                  setError('')
                }}
                aria-describedby="analysis-help-text"
              />
            </label>
          </>
        )}
        <button
          className="button primary"
          onClick={runAnalysis}
          disabled={isCorrelationAnalysis
            ? !selectedXVariable || !selectedYVariable || numericVariables.length < 2
            : isRegressionAnalysis
              ? !selectedDependentVariable || effectivePredictorVariables.length === 0
                || effectivePredictorVariables.includes(selectedDependentVariable) || numericVariables.length < 2
              : isGroupComparisonAnalysis
                ? isPairedComparison
                  ? !selectedFirstMeasurement || !selectedSecondMeasurement || selectedFirstMeasurement === selectedSecondMeasurement
                  : !selectedGroupValue || !selectedGroupingVariable || categoryVariables.length === 0
                : isCategoricalAnalysis
                  ? categoryVariables.length === 0 || (isGoodnessOfFitAnalysis
                    ? !selectedCategoricalVariable
                    : !selectedContingencyRowVariable || !selectedContingencyColumnVariable
                      || selectedContingencyRowVariable === selectedContingencyColumnVariable)
                  : !selectedVariable}
        >
          Run analysis
        </button>
        <span id="analysis-help-text" className="analysis-help">
          {isCorrelationAnalysis
            ? 'Complete pairs are used; correlation measures association, not causation.'
            : isRegressionAnalysis
              ? 'Select one or more predictors; Ctrl/Cmd-click to select multiple variables.'
              : isGroupComparisonAnalysis
                ? isPairedComparison
                  ? isWilcoxonAnalysis
                    ? 'Measurements are matched by dataset row; zero differences are excluded before signed ranking.'
                    : 'Measurements are matched by dataset row; incomplete pairs are excluded.'
                  : isNonparametricAnalysis
                    ? 'Rank tests compare rank distributions; they do not universally test medians when group shapes differ.'
                    : 'Groups are compared as observed; assumptions are not automatically tested.'
                : isCategoricalAnalysis
                  ? isGoodnessOfFitAnalysis
                    ? equalProportions
                      ? 'List every expected category, including categories with zero observed counts; proportions are equal only because you selected this option.'
                      : 'List every expected category as “category = probability”; probabilities must be non-negative and sum to 1.'
                    : isFisherExactAnalysis
                      ? 'Fisher’s exact test is available only for a 2×2 table and is never substituted automatically.'
                      : 'Complete cases are used; sparse expected frequencies are reported and no categories are merged.'
                  : 'Enter unique values from 0 to 100, separated by commas.'}
        </span>
      </section>

      {error && <div className="analysis-error" role="alert">{error}</div>}

      <div className="analysis-content">
        {currentResult && currentAnalysis.id === DESCRIPTIVE_STATISTICS_ID && resultTable && summary ? (
          <>
            <section className="analysis-results-panel" aria-label="Descriptive statistics results">
              <div className="analysis-section-heading">
                <div>
                  <h3>Results</h3>
                  <span>{summary.variable} · {summary.n.toLocaleString()} valid observations</span>
                </div>
              </div>
              <div className="analysis-results-scroll">
                <table className="analysis-results-table">
                  <thead>
                    <tr><th>Statistic</th><th>Value</th></tr>
                  </thead>
                  <tbody>
                    {resultTable.rows.map((row, index) => {
                      const section = typeof row.section === 'string' ? row.section : ''
                      const statistic = typeof row.statistic === 'string' ? row.statistic : ''
                      const value = row.value ?? null
                      const previousSection = index > 0 ? resultTable.rows[index - 1].section : undefined
                      return (
                        <Fragment key={`${section}-${statistic}`}>
                          {section !== previousSection && (
                            <tr className="analysis-table-group"><th colSpan={2}>{section}</th></tr>
                          )}
                          <tr>
                            <td>{statistic}</td>
                            <td>{formatValue(value)}</td>
                          </tr>
                        </Fragment>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {currentResult.warnings && currentResult.warnings.length > 0 && (
                <ul className="analysis-warnings" aria-label="Analysis warnings">
                  {currentResult.warnings.map((warning, index) => <li key={`${warning.code}-${index}`}>{warning.message}</li>)}
                </ul>
              )}
            </section>

            <section className="analysis-visualization-panel" aria-label="Descriptive visualizations">
              <div className="analysis-section-heading">
                <div>
                  <h3>Distribution</h3>
                  <span>{plotValues.length.toLocaleString()} observations shown</span>
                </div>
                <div className="analysis-visualization-tabs" role="group" aria-label="Visualization type">
                  <button
                    className={visualization === 'histogram' ? 'active' : ''}
                    aria-pressed={visualization === 'histogram'}
                    onClick={() => setVisualization('histogram')}
                  >Histogram</button>
                  <button
                    className={visualization === 'box-plot' ? 'active' : ''}
                    aria-pressed={visualization === 'box-plot'}
                    onClick={() => setVisualization('box-plot')}
                  >Box plot</button>
                </div>
              </div>
              <DescriptiveStatisticsPlot
                values={plotValues}
                variable={summary.variable}
                visualization={visualization}
              />
            </section>
          </>
        ) : currentResult && isCorrelationAnalysis && coefficient !== undefined && sampleSize !== undefined && testStatistic ? (
          <>
            <section className="analysis-results-panel correlation-results-panel" aria-label="Correlation analysis results">
              <div className="analysis-section-heading">
                <div>
                  <h3>{correlationMethod === 'pearson' ? 'Pearson correlation' : 'Spearman correlation'}</h3>
                  <span>{selectedXVariable} × {selectedYVariable} · {sampleSize.toLocaleString()} complete pairs</span>
                </div>
              </div>
              <div className="analysis-results-scroll">
                <dl className="correlation-result-grid">
                  <div>
                    <dt>{correlationMethod === 'pearson' ? 'Correlation coefficient (r)' : 'Rank correlation (ρ)'}</dt>
                    <dd>{formatValue(coefficient)}</dd>
                  </div>
                  <div><dt>Sample size (n)</dt><dd>{sampleSize.toLocaleString()}</dd></div>
                  <div>
                    <dt>{testStatistic.name}</dt>
                    <dd>{formatTestStatistic(testStatistic.value, testStatistic.limit)}</dd>
                  </div>
                  <div>
                    <dt>Degrees of freedom</dt>
                    <dd>{typeof testStatistic.degreesOfFreedom === 'number'
                      ? formatValue(testStatistic.degreesOfFreedom)
                      : 'Not available'}</dd>
                  </div>
                  <div>
                    <dt>Two-sided p-value</dt>
                    <dd>{testStatistic.pValue === undefined ? 'Not available' : formatPValue(testStatistic.pValue)}</dd>
                  </div>
                  {confidenceInterval && (
                    <div className="correlation-confidence-interval">
                      <dt>95% confidence interval (Fisher z)</dt>
                      <dd>[{formatValue(confidenceInterval.lower)}, {formatValue(confidenceInterval.upper)}]</dd>
                    </div>
                  )}
                  {correlationMethod === 'pearson' && !confidenceInterval && (
                    <div className="correlation-confidence-interval">
                      <dt>95% confidence interval</dt><dd>Not available</dd>
                    </div>
                  )}
                </dl>
                <p className="correlation-interpretation">
                  {describeCorrelation(coefficient, correlationMethod)}
                  <span> Strength labels are descriptive guidance, not universal scientific standards.</span>
                </p>
                <p className="correlation-causation">Correlation alone does not establish causation.</p>
                <p className="correlation-assumptions">
                  {correlationMethod === 'pearson'
                    ? 'Linearity, independent pairs, and bivariate-normal assumptions were not tested.'
                    : 'Monotonicity and independent-pair assumptions were not tested.'}
                </p>
              </div>
              {currentResult.warnings && currentResult.warnings.length > 0 && (
                <ul className="analysis-warnings" aria-label="Analysis warnings">
                  {currentResult.warnings.map((warning, index) => <li key={`${warning.code}-${index}`}>{warning.message}</li>)}
                </ul>
              )}
            </section>

            <section className="analysis-visualization-panel" aria-label="Correlation scatter plot">
              <div className="analysis-section-heading correlation-plot-heading">
                <div>
                  <h3>Scatter plot</h3>
                  <span>{correlationPlotValues.xValues.length.toLocaleString()} complete pairs shown</span>
                </div>
                <label className="analysis-trendline-toggle">
                  <input
                    type="checkbox"
                    checked={showTrendline}
                    onChange={(event) => setShowTrendline(event.currentTarget.checked)}
                  />
                  Least-squares trendline
                </label>
                <span className="analysis-help">Visual reference only; it does not change Spearman’s calculation.</span>
              </div>
              <CorrelationPlot
                xValues={correlationPlotValues.xValues}
                yValues={correlationPlotValues.yValues}
                xVariable={selectedXVariable}
                yVariable={selectedYVariable}
                trendline={trendline}
              />
            </section>
          </>
        ) : currentResult && isRegressionAnalysis && regressionDiagnostics.length > 0 ? (
          <>
            <section className="analysis-results-panel regression-results-panel" aria-label="Linear regression results">
              <div className="analysis-section-heading">
                <div>
                  <h3>Model summary</h3>
                  <span>{selectedDependentVariable} · {sampleSize?.toLocaleString() ?? '0'} complete observations</span>
                </div>
              </div>
              <div className="analysis-results-scroll regression-results-scroll">
                <dl className="correlation-result-grid regression-result-grid">
                  {currentResult.estimates?.map((estimate) => (
                    <div key={estimate.id}>
                      <dt>{estimate.label}</dt>
                      <dd>{formatValue(estimate.value)}</dd>
                    </div>
                  ))}
                  <div>
                    <dt>Residual degrees of freedom</dt>
                    <dd>{testStatistic && typeof testStatistic.degreesOfFreedom === 'object'
                      ? formatValue(testStatistic.degreesOfFreedom.denominator)
                      : 'Not available'}</dd>
                  </div>
                  <div>
                    <dt>{testStatistic?.name ?? 'Model F-statistic'}</dt>
                    <dd>{formatTestStatistic(testStatistic?.value ?? null, testStatistic?.limit)}</dd>
                  </div>
                  <div>
                    <dt>Model p-value</dt>
                    <dd>{testStatistic?.pValue === undefined ? 'Not available' : formatPValue(testStatistic.pValue)}</dd>
                  </div>
                  {testStatistic && typeof testStatistic.degreesOfFreedom === 'object' && (
                    <div>
                      <dt>Model degrees of freedom (numerator, denominator)</dt>
                      <dd>{formatValue(testStatistic.degreesOfFreedom.numerator)}, {formatValue(testStatistic.degreesOfFreedom.denominator)}</dd>
                    </div>
                  )}
                </dl>
                <p className="correlation-causation">
                  Statistical significance does not establish practical importance or causation.
                </p>
                <div className="regression-tables">
                  {currentResult.tables?.[0] && <ResultsTable title="Coefficient table" table={currentResult.tables[0]} />}
                  {currentResult.tables?.[1] && <ResultsTable title="Model sums of squares" table={currentResult.tables[1]} />}
                  {currentResult.tables?.[2] && <ResultsTable title="Residual summary" table={currentResult.tables[2]} />}
                  {effectivePredictorVariables.length > 1 && currentResult.tables?.[3] && (
                    <ResultsTable title="Variance inflation factors" table={currentResult.tables[3]} />
                  )}
                </div>
                {currentResult.assumptionChecks && (
                  <div className="regression-assumptions">
                    <h4>Assumptions and diagnostics</h4>
                    {currentResult.assumptionChecks.map((check) => (
                      <p key={check.id}><strong>{check.label}:</strong> {check.detail}</p>
                    ))}
                  </div>
                )}
              </div>
              {currentResult.warnings && currentResult.warnings.length > 0 && (
                <ul className="analysis-warnings" aria-label="Analysis warnings">
                  {currentResult.warnings.map((warning, index) => <li key={`${warning.code}-${index}`}>{warning.message}</li>)}
                </ul>
              )}
            </section>

            <section className="analysis-visualization-panel" aria-label="Regression diagnostics">
              <div className="analysis-section-heading">
                <div>
                  <h3>Model diagnostics</h3>
                  <span>{sampleSize?.toLocaleString() ?? '0'} observations used</span>
                </div>
                <div className="analysis-visualization-tabs" role="group" aria-label="Regression diagnostic visualization">
                  {regressionDiagnostics.map((diagnostic: AnalysisDiagnosticData) => (
                    <button
                      className={activeRegressionDiagnostic === diagnostic.id ? 'active' : ''}
                      aria-pressed={activeRegressionDiagnostic === diagnostic.id}
                      key={diagnostic.id}
                      onClick={() => setRegressionVisualization(diagnostic.id)}
                    >{diagnostic.label}</button>
                  ))}
                </div>
              </div>
              <RegressionDiagnosticsPlot
                diagnostics={regressionDiagnostics}
                selectedDiagnostic={activeRegressionDiagnostic}
                dependentVariable={selectedDependentVariable}
                predictorNames={effectivePredictorVariables}
              />
            </section>
          </>
        ) : currentResult && isGroupComparisonAnalysis && testStatistic ? (
          <>
            <section className="analysis-results-panel group-comparison-results-panel" aria-label="Group comparison results">
              <div className="analysis-section-heading">
                <div>
                  <h3>{currentAnalysis.name}</h3>
                  <span>{currentResult.summary}</span>
                </div>
              </div>
              <div className="analysis-results-scroll group-comparison-results-scroll">
                <dl className="correlation-result-grid group-comparison-result-grid">
                  <div>
                    <dt>{testStatistic.name}</dt>
                    <dd>{formatTestStatistic(testStatistic.value, testStatistic.limit)}</dd>
                  </div>
                  <div>
                    <dt>p-value</dt>
                    <dd>{testStatistic.pValue === undefined ? 'Not available' : formatPValue(testStatistic.pValue)}</dd>
                  </div>
                  <div>
                    <dt>{isPairedComparison ? 'Matched pairs' : 'Complete observations'}</dt>
                    <dd>{currentResult.sampleSizes?.reduce((total, sample) => total + sample.n, 0).toLocaleString()}</dd>
                  </div>
                  {testStatistic.degreesOfFreedom !== undefined && (
                    <div>
                      <dt>Degrees of freedom</dt>
                      <dd>{typeof testStatistic.degreesOfFreedom === 'number'
                        ? formatValue(testStatistic.degreesOfFreedom)
                        : `${formatValue(testStatistic.degreesOfFreedom.numerator)}, ${formatValue(testStatistic.degreesOfFreedom.denominator)}`}</dd>
                    </div>
                  )}
                  {currentResult.estimates?.filter(({ id }) => id === 'mean-difference').map((estimate) => (
                    <div key={estimate.id}>
                      <dt>{estimate.label}</dt>
                      <dd>{formatValue(estimate.value)}</dd>
                    </div>
                  ))}
                  {currentResult.estimates?.filter(({ id }) => id === 'pooled-standard-deviation').map((estimate) => (
                    <div key={estimate.id}>
                      <dt>{estimate.label}</dt>
                      <dd>{formatValue(estimate.value)}</dd>
                    </div>
                  ))}
                  {isNonparametricAnalysis && currentResult.estimates?.map((estimate) => (
                    <div key={estimate.id}>
                      <dt>{estimate.label}</dt>
                      <dd>{formatValue(estimate.value)}</dd>
                    </div>
                  ))}
                  {isNonparametricAnalysis && (
                    <div>
                      <dt>Inference method</dt>
                      <dd>{String(currentResult.metadata?.pValueMethod ?? 'Not available')}</dd>
                    </div>
                  )}
                  {currentResult.effectSizes?.map((effect) => (
                    <div key={effect.name}>
                      <dt>{effect.name}</dt>
                      <dd>{formatValue(effect.value)}</dd>
                    </div>
                  ))}
                  {currentResult.confidenceIntervals?.map((interval) => (
                    <div className="group-comparison-confidence-interval" key={interval.estimateId}>
                      <dt>{Math.round(interval.level * 100)}% confidence interval for mean difference</dt>
                      <dd>[{formatValue(interval.lower)}, {formatValue(interval.upper)}]</dd>
                    </div>
                  ))}
                </dl>
                {currentResult.effectSizes?.map((effect) => (
                  <p className="group-comparison-effect-note" key={`${effect.name}-definition`}>
                    <strong>{effect.name}:</strong> {effect.interpretation}
                  </p>
                ))}
                <p className="correlation-causation">
                  Statistical significance does not establish practical importance or causation.
                </p>
                {isNonparametricAnalysis && (
                  <p className="group-comparison-effect-note">
                    Rank tests compare ranked outcomes. Their results do not universally represent differences in medians, especially when group distribution shapes differ.
                  </p>
                )}
                <div className="group-comparison-tables">
                  {currentResult.tables?.[0] && <ResultsTable
                    title={isNonparametricAnalysis
                      ? isWilcoxonAnalysis ? 'Matched signed-rank summary' : 'Group and rank summaries'
                      : 'Group summaries'}
                    table={currentResult.tables[0]}
                  />}
                  {!isNonparametricAnalysis && currentResult.tables?.[1] && <ResultsTable
                    title={currentAnalysis.id === GROUP_COMPARISON_IDS.welchAnova
                      ? 'Descriptive sums of squares (not Welch test weights)'
                      : 'ANOVA sums of squares'}
                    table={currentResult.tables[1]}
                  />}
                  {isNonparametricAnalysis && isKruskalWallisAnalysis && currentResult.tables?.[1] && <ResultsTable
                    title="Dunn pairwise comparisons — Holm adjustment"
                    table={currentResult.tables[1]}
                  />}
                  {!isNonparametricAnalysis && currentResult.tables?.[2] && <ResultsTable
                    title={`Post-hoc comparisons — ${String(currentResult.metadata?.postHocMethod ?? '')}`}
                    table={currentResult.tables[2]}
                  />}
                </div>
                {!currentResult.tables?.[2] && !isNonparametricAnalysis && (currentAnalysis.id === GROUP_COMPARISON_IDS.oneWayAnova
                  || currentAnalysis.id === GROUP_COMPARISON_IDS.welchAnova) && (
                  <p className="group-comparison-posthoc-note">
                    Pairwise post-hoc comparisons are run only when the omnibus p-value is below 0.05.
                  </p>
                )}
                {!currentResult.tables?.[1] && isKruskalWallisAnalysis && (
                  <p className="group-comparison-posthoc-note">
                    Dunn pairwise comparisons with Holm adjustment are run only when the Kruskal–Wallis p-value is below 0.05.
                  </p>
                )}
                {currentResult.assumptionChecks && (
                  <div className="regression-assumptions">
                    <h4>Assumptions and limitations</h4>
                    {currentResult.assumptionChecks.map((check) => (
                      <p key={check.id}><strong>{check.label}:</strong> {check.detail}</p>
                    ))}
                  </div>
                )}
              </div>
              {currentResult.warnings && currentResult.warnings.length > 0 && (
                <ul className="analysis-warnings" aria-label="Analysis warnings">
                  {currentResult.warnings.map((warning, index) => <li key={`${warning.code}-${index}`}>{warning.message}</li>)}
                </ul>
              )}
            </section>

            <section className="analysis-visualization-panel" aria-label="Group comparison box plot">
              <div className="analysis-section-heading">
                <div>
                  <h3>{isPairedComparison ? 'Paired-difference distribution' : 'Outcome distributions by group'}</h3>
                  <span>{groupComparisonPlotData.reduce((total, group) => total + group.values.length, 0).toLocaleString()} observations shown</span>
                </div>
              </div>
              <GroupComparisonPlot groups={groupComparisonPlotData} variable={groupComparisonPlotVariable} />
            </section>
          </>
        ) : currentResult && isCategoricalAnalysis ? (
          <>
            <section className="analysis-results-panel categorical-results-panel" aria-label="Categorical analysis results">
              <div className="analysis-section-heading">
                <div>
                  <h3>{currentAnalysis.name}</h3>
                  <span>{currentResult.summary}</span>
                </div>
              </div>
              <div className="analysis-results-scroll categorical-results-scroll">
                <dl className="correlation-result-grid categorical-result-grid">
                  {testStatistic && (
                    <div>
                      <dt>{isFisherExactAnalysis ? 'Two-sided exact p-value' : testStatistic.name}</dt>
                      <dd>{isFisherExactAnalysis
                        ? formatPValue(testStatistic.pValue ?? testStatistic.value ?? 0)
                        : formatTestStatistic(testStatistic.value)}</dd>
                    </div>
                  )}
                  {!isFisherExactAnalysis && testStatistic?.pValue !== undefined && (
                    <div><dt>p-value</dt><dd>{formatPValue(testStatistic.pValue)}</dd></div>
                  )}
                  {!isFisherExactAnalysis && testStatistic?.degreesOfFreedom !== undefined && (
                    <div>
                      <dt>Degrees of freedom</dt>
                      <dd>{typeof testStatistic.degreesOfFreedom === 'number'
                        ? formatValue(testStatistic.degreesOfFreedom)
                        : `${formatValue(testStatistic.degreesOfFreedom.numerator)}, ${formatValue(testStatistic.degreesOfFreedom.denominator)}`}</dd>
                    </div>
                  )}
                  <div><dt>Complete observations</dt><dd>{sampleSize?.toLocaleString() ?? '0'}</dd></div>
                  {currentResult.estimates?.map((estimate) => (
                    <div key={estimate.id}><dt>{estimate.label}</dt><dd>{formatValue(estimate.value)}</dd></div>
                  ))}
                  {currentResult.effectSizes?.map((effect) => (
                    <div key={effect.name}><dt>{effect.name}</dt><dd>{formatValue(effect.value)}</dd></div>
                  ))}
                </dl>
                {currentResult.effectSizes?.map((effect) => (
                  <p className="group-comparison-effect-note" key={`${effect.name}-definition`}>
                    <strong>{effect.name}:</strong> {effect.interpretation}
                  </p>
                ))}
                <p className="correlation-causation">
                  A significant association or goodness-of-fit result does not establish causation.
                </p>
                {isFisherExactAnalysis && currentResult.tables?.[1] && (
                  <div className="regression-tables">
                    <ResultsTable title="Fisher exact inference and odds ratio" table={currentResult.tables[1]} />
                  </div>
                )}
                {currentResult.tables && currentResult.tables.length > 0 && !isFisherExactAnalysis && (
                  <div className="regression-tables categorical-result-tables">
                    {isGoodnessOfFitAnalysis ? (
                      <ResultsTable title="Observed and expected category frequencies" table={currentResult.tables[0]} maxRows={30} />
                    ) : (
                      <>
                        <ResultsTable title="Observed contingency table" table={currentResult.tables[0]} maxRows={30} maxColumns={15} />
                        {currentResult.tables[1] && <ResultsTable title="Expected frequencies" table={currentResult.tables[1]} maxRows={30} maxColumns={15} />}
                        {currentResult.tables[2] && <ResultsTable title="Pearson standardized residuals" table={currentResult.tables[2]} maxRows={30} maxColumns={15} />}
                        {currentResult.tables[3] && <ResultsTable title="Column totals" table={currentResult.tables[3]} maxRows={30} />}
                      </>
                    )}
                  </div>
                )}
                {isFisherExactAnalysis && currentResult.tables?.[2] && (
                  <div className="regression-tables">
                    <ResultsTable title="Column margins" table={currentResult.tables[2]} />
                  </div>
                )}
                {currentResult.assumptionChecks && (
                  <div className="regression-assumptions">
                    <h4>Assumptions and limitations</h4>
                    {currentResult.assumptionChecks.map((check) => (
                      <p key={check.id}><strong>{check.label}:</strong> {check.detail}</p>
                    ))}
                  </div>
                )}
              </div>
              {currentResult.warnings && currentResult.warnings.length > 0 && (
                <ul className="analysis-warnings" aria-label="Analysis warnings">
                  {currentResult.warnings.map((warning, index) => <li key={`${warning.code}-${index}`}>{warning.message}</li>)}
                </ul>
              )}
            </section>

            <section className="analysis-visualization-panel" aria-label="Categorical analysis visualization">
              <div className="analysis-section-heading">
                <div>
                  <h3>{isGoodnessOfFitAnalysis ? 'Observed vs expected frequencies' : 'Observed contingency counts'}</h3>
                  <span>{isGoodnessOfFitAnalysis ? selectedCategoricalVariable : `${selectedContingencyRowVariable} × ${selectedContingencyColumnVariable}`}</span>
                </div>
              </div>
              {currentResult.tables?.[0] && (
                <CategoricalPlot
                  table={currentResult.tables[0]}
                  kind={isGoodnessOfFitAnalysis ? 'goodness-of-fit' : 'contingency'}
                  variable={isGoodnessOfFitAnalysis ? selectedCategoricalVariable : selectedContingencyColumnVariable}
                />
              )}
            </section>
          </>
        ) : (
          <section className="analysis-empty-results">
            <h3>{isCategoricalAnalysis
              ? categoryVariables.length === 0
                ? 'No categorical variables found'
                : isGoodnessOfFitAnalysis
                  ? 'Ready to test a specified distribution'
                  : categoryVariables.length > 1 ? 'Ready to test categorical association' : 'Add a second categorical variable'
              : isGroupComparisonAnalysis
              ? numericVariables.length === 0
                ? 'No numerical variables found'
                : isPairedComparison
                  ? numericVariables.length > 1 ? 'Ready to compare paired measurements' : 'Add a second numerical variable'
                  : categoryVariables.length > 0 ? 'Ready to compare groups' : 'No categorical grouping variables found'
              : numericVariables.length ? 'Ready to analyze' : 'No numerical variables found'}</h3>
            <p>{isCategoricalAnalysis
              ? categoryVariables.length === 0
                ? 'Mark a text or numeric-coded column as categorical in the Spreadsheet workspace.'
                : isGoodnessOfFitAnalysis
                  ? 'List every expected category and its probability, or explicitly select equal proportions.'
                  : categoryVariables.length > 1
                    ? isFisherExactAnalysis
                      ? 'Choose two categorical variables with exactly two observed categories each.'
                      : 'Choose two categorical variables to view the observed and expected contingency tables.'
                    : 'Add or mark a second column as categorical to build a contingency table.'
              : isGroupComparisonAnalysis
              ? isPairedComparison
                ? numericVariables.length > 1
                  ? `Choose two measurements from matched dataset rows, then run the ${isWilcoxonAnalysis ? 'Wilcoxon signed-rank test' : 'paired-samples t-test'}.`
                  : 'Add a second numerical variable to run the selected paired comparison.'
                : categoryVariables.length > 0
                  ? 'Choose a numeric outcome and categorical grouping variable, then run the selected group comparison.'
                  : 'Add or mark a column as categorical to compare groups.'
              : numericVariables.length
                ? isCorrelationAnalysis
                  ? numericVariables.length > 1
                    ? 'Choose two numerical variables and a correlation method, then run Correlation Analysis.'
                    : 'Add a second numerical variable to run Correlation Analysis.'
                  : isRegressionAnalysis
                    ? numericVariables.length > 1
                      ? 'Choose a dependent variable and one or more predictors, then run Linear Regression.'
                      : 'Add another numerical variable to run Linear Regression.'
                    : 'Choose a numerical variable and run Descriptive Statistics to view its summary and distribution.'
                : 'Import or create numerical columns, or change a column’s type in the Spreadsheet workspace.'}</p>
          </section>
        )}
      </div>
    </main>
  )
}
