# ScatterLab Product and Architecture Plan

## 1. Purpose

ScatterLab is evolving from a browser-based data exploration tool into a portfolio-quality analyst workspace. The target product should demonstrate an end-to-end workflow:

1. Start with a business question.
2. Import and understand data.
3. Profile and clean the data.
4. Query and analyze it.
5. Build visual explanations.
6. Assemble a dashboard and report.
7. Save and reproduce the work.

The primary audience is:

- Job seekers demonstrating analyst skills.
- Learners practicing real analytical workflows.
- Recruiters or hiring managers reviewing a self-contained portfolio project.

The application remains local-first: user data should stay in the browser unless the user explicitly exports it.

## 2. Product goals

### Must demonstrate

- Business-oriented analytical thinking.
- Data cleaning and validation.
- SQL proficiency.
- Statistical reasoning and appropriate caveats.
- Clear visual communication.
- Reproducible project workflow.
- Accessible, responsive, and reliable UI engineering.

### Quality principles

- Raw data is never destroyed.
- Every transformation is inspectable and reversible.
- Analysis results identify their input data and method.
- Charts and reports use shared rendering primitives.
- Expensive processing runs off the UI thread where practical.
- Saved project files are versioned and migratable.
- Statistical output includes assumptions, warnings, and limitations.

## 3. Current architecture

The existing application is a React and TypeScript single-page application using Zustand for state, Plotly for visualization, Papa Parse for CSV parsing, and SheetJS for Excel parsing.

Current areas include:

- Chart workspace.
- Spreadsheet workspace.
- Statistical analysis workspace.
- Dataset parsing and filtering utilities.
- Analysis registry and domain-specific analysis modules.
- Workspace-scoped undo/redo.

Important existing files:

- `src/App.tsx`: application shell and workspace coordination.
- `src/store.ts`: current global Zustand state and editing history.
- `src/types.ts`: current dataset, variable, and filter types.
- `src/utils/data.ts`: parsing, normalization, filtering, and serialization.
- `src/analysis/`: statistical calculation engine and analysis registry.
- `src/features/`: chart, spreadsheet, and analysis UI.
- `docs/statistical-analysis-policies.md`: statistical conventions and disclosure rules.

The current architecture is a good foundation, but the dataset and UI state need to be separated before adding cleaning pipelines, SQL, dashboards, reports, and saved projects.

## 4. Target architecture

```text
Import source
    |
    v
Raw dataset snapshot
    |
    v
Transformation pipeline
    |
    v
Working dataset
    |------------------|------------------|------------------|
    v                  v                  v                  v
SQL queries       Statistical tests   Visualizations    Time-series models
    |                  |                  |                  |
    |------------------|------------------|------------------|
                              v
                       Dashboard widgets
                              |
                              v
                         Report document
                              |
                              v
                    HTML / print / data export
```

### Proposed source structure

```text
src/
  app/
    App.tsx
    routes.ts
    providers.tsx

  domain/
    datasets/
    transformations/
    analyses/
    projects/
    dashboards/
    reports/
    case-studies/

  features/
    case-study/
    data-cleaning/
    sql-workspace/
    dashboard/
    reporting/
    time-series/
    chart-workspace/
    spreadsheet-workspace/
    statistical-analysis/

  infrastructure/
    persistence/
    workers/
    sql/
    exports/

  components/
    ui/
    app-shell/
    data-display/

  store/
    appStore.ts
    projectStore.ts
    workspaceStore.ts

  types/
    dataset.ts
    project.ts
    dashboard.ts
    report.ts
```

This is a target structure. It should be introduced incrementally rather than through a large rewrite.

## 5. Core domain model

### Project document

Every durable project should be represented by a versioned document rather than a raw Zustand snapshot.

```ts
interface ProjectDocument {
  schemaVersion: number
  id: string
  name: string
  description?: string
  createdAt: string
  updatedAt: string

  caseStudy?: CaseStudyProgress
  sources: DataSource[]
  datasets: DatasetSnapshot[]
  transformations: TransformationStep[]
  queries: SqlQuery[]
  analyses: AnalysisRun[]
  dashboards: DashboardDocument[]
  reports: ReportDocument[]
  preferences: ProjectPreferences
}
```

### Dataset lifecycle

```text
DataSource -> RawDatasetSnapshot -> TransformationStep[] -> WorkingDataset
```

The raw snapshot must remain immutable. The working dataset is derived by replaying the transformation steps. This provides reset, auditability, and reproducibility.

### State boundaries

Use separate stores or store slices for:

- `projectState`: project metadata and persistence status.
- `datasetState`: raw snapshots, working dataset, and transformations.
- `workspaceState`: active workspace and temporary UI state.
- `analysisState`: analysis inputs and saved results.
- `dashboardState`: layout and widget configuration.
- `reportState`: report sections and export status.

Short-lived UI state should not be persisted unless it is part of a saved project.

## 6. Feature specifications

## 6.1 Guided case study

### Goal

Guide a user through a realistic business analysis instead of presenting only a blank data tool.

### Proposed structure

```text
src/features/case-study/
  CaseStudyCatalog.tsx
  CaseStudyWorkspace.tsx
  CaseStudyStep.tsx
  caseStudies/
    churn.ts
    ecommerce.ts
  types.ts
```

### Core model

```ts
interface CaseStudyDefinition {
  id: string
  title: string
  businessContext: string
  learningObjectives: string[]
  datasetSource: string
  steps: CaseStudyStepDefinition[]
}

interface CaseStudyStepDefinition {
  id: string
  title: string
  prompt: string
  hints?: string[]
  requiredAction?: RequiredAction
  successCriteria?: SuccessCriteria
}
```

### Initial case studies

- Customer churn: retention drivers and segment differences.
- E-commerce sales: revenue, orders, regions, and time trends.
- Marketing campaign: conversion rate and channel performance.

### Acceptance criteria

- A user can start a case study from the landing screen.
- The case study loads a sample project and dataset.
- Each step explains the business context and expected outcome.
- Progress is saved in the project document.
- A completed case study produces an exportable report.

## 6.2 Data cleaning workspace

### Goal

Make data preparation visible, repeatable, and safe.

### Proposed structure

```text
src/features/data-cleaning/
  CleaningWorkspace.tsx
  CleaningStepList.tsx
  CleaningPreview.tsx
  CleaningOperationEditor.tsx
src/domain/transformations/
  transformations.ts
  transformationExecutor.ts
  dataQuality.ts
```

### Operations

- Rename columns.
- Change column types.
- Fill missing values.
- Remove duplicates.
- Filter rows.
- Remove columns.
- Create calculated columns.
- Normalize category labels.
- Detect and flag outliers.

### Transformation model

```ts
type TransformationStep = {
  id: string
  type: string
  parameters: Record<string, unknown>
  createdAt: string
}
```

Each operation returns the resulting dataset, affected row/column counts, and warnings.

### Acceptance criteria

- Raw data can be restored at any time.
- Every cleaning operation appears in an ordered step list.
- A step can be edited, disabled, reordered, or removed.
- The preview shows before/after effects.
- Cleaning decisions are included in saved projects and reports.

## 6.3 SQL workspace

### Goal

Demonstrate practical SQL skills while keeping uploaded data local.

### Technical approach

Use DuckDB-WASM in a Web Worker. Register the current working dataset as a table, execute queries off the main thread, and return structured query results.

### Proposed structure

```text
src/features/sql-workspace/
  SqlWorkspace.tsx
  SqlEditor.tsx
  QueryTabs.tsx
  QueryResults.tsx
  QueryHistory.tsx
src/infrastructure/sql/
  duckdbClient.ts
  sqlWorker.ts
  sqlSchema.ts
```

### Features

- SQL editor with syntax highlighting.
- Schema browser.
- Run and cancel query.
- Query history.
- Saved queries.
- Query result table.
- Export query results.
- Create a chart or dashboard widget from results.

### Acceptance criteria

- A user can query the working dataset with SQL.
- SQL errors are shown clearly without crashing the workspace.
- Query results can be saved into the project.
- Query result data can feed charts, dashboards, and reports.
- SQL execution does not freeze the interface.

## 6.4 Dashboard builder

### Goal

Allow users to assemble a business-facing dashboard from reusable widgets.

### Proposed structure

```text
src/features/dashboard/
  DashboardWorkspace.tsx
  DashboardCanvas.tsx
  DashboardToolbar.tsx
  WidgetRenderer.tsx
  WidgetLibrary.tsx
  WidgetSettings.tsx
src/domain/dashboards/
  dashboardTypes.ts
  widgetDataResolver.ts
```

### Widget types

- KPI card.
- Bar chart.
- Line chart.
- Scatter plot.
- Histogram.
- Box plot.
- Table.
- Text/markdown.
- Statistical-analysis summary.

### Widget data sources

Widgets should reference a source rather than duplicate data:

```ts
type WidgetSource =
  | { kind: 'dataset'; id: string }
  | { kind: 'sql-query'; id: string }
  | { kind: 'analysis-result'; id: string }
```

### Acceptance criteria

- Widgets can be added, moved, resized, configured, and deleted.
- Dashboard filters affect compatible widgets consistently.
- Existing chart renderers are reused.
- Dashboards can be saved and exported.
- Dashboard layout is usable on desktop and smaller screens.

## 6.5 Report and export workflow

### Goal

Turn analysis work into a clear analyst-style deliverable.

### Proposed structure

```text
src/features/reporting/
  ReportWorkspace.tsx
  ReportSectionEditor.tsx
  ReportPreview.tsx
  ExportDialog.tsx
src/infrastructure/exports/
  htmlExport.ts
  printExport.ts
  csvExport.ts
```

### Report sections

- Title and executive summary.
- Business question.
- Data source and cleaning decisions.
- Charts.
- Tables.
- Statistical analysis results.
- Findings.
- Recommendations.
- Limitations.

```ts
type ReportSection =
  | { type: 'heading'; text: string }
  | { type: 'text'; markdown: string }
  | { type: 'chart'; chartId: string }
  | { type: 'table'; tableId: string }
  | { type: 'analysis'; analysisId: string }
  | { type: 'insight'; finding: string; recommendation?: string }
```

### Export order

1. HTML report.
2. Print-friendly report and browser PDF workflow.
3. CSV/data export.
4. PNG chart export.
5. Dedicated PDF generation only if needed later.

## 6.6 Time-series analysis

### Goal

Support common business questions involving trends, seasonality, and change over time.

### Proposed structure

```text
src/features/time-series/
  TimeSeriesWorkspace.tsx
  DateColumnPicker.tsx
  TimeSeriesChart.tsx
  ForecastPanel.tsx
  AnomalyPanel.tsx
src/domain/analyses/time-series/
  resampling.ts
  rollingStatistics.ts
  forecasting.ts
  anomalyDetection.ts
```

### Initial scope

- Date-column detection and validation.
- Daily, weekly, and monthly aggregation.
- Rolling averages.
- Period-over-period percentage change.
- Trendline.
- Basic anomaly detection.
- Transparent baseline forecasting.

Start with naive, moving-average, and seasonal-naive forecasts. Every forecast must display its method, input period, and limitations.

### Acceptance criteria

- Dates are parsed and sorted reliably.
- Duplicate and missing dates are reported.
- Aggregation choices are explicit.
- Forecasts show uncertainty or a clear limitation when uncertainty is not implemented.
- Time-series outputs can be added to dashboards and reports.

## 6.7 Saved projects

### Goal

Allow a user to stop and resume a complete analysis without losing work.

### Storage approach

Use IndexedDB for local project storage and a portable `.scatterlab` JSON file for import/export.

```text
src/infrastructure/persistence/
  projectRepository.ts
  indexedDbRepository.ts
  fileProjectRepository.ts
  migrations.ts
```

### Features

- New project.
- Save and autosave.
- Load project.
- Duplicate project.
- Rename project.
- Delete project.
- Export project file.
- Import project file.
- Schema migration.

### Acceptance criteria

- A project reloads with its data, transformations, queries, analyses, dashboards, and reports.
- Older project versions can be migrated.
- Corrupt or incompatible files produce recoverable errors.
- Large datasets do not block the main thread during persistence.

## 6.8 Accessibility and performance polish

### Accessibility

Create reusable UI primitives for buttons, dialogs, tabs, forms, tables, and live regions. Standardize:

- Keyboard navigation.
- Visible focus indicators.
- Dialog focus trapping.
- Form labels and descriptions.
- Screen-reader announcements for errors and long-running work.
- Table captions and semantic headers.
- Color-independent chart meaning.
- Reduced-motion support.
- High-contrast-compatible colors.

### Performance

- Keep spreadsheet virtualization.
- Move profiling, cleaning, SQL, and time-series calculations into Workers.
- Lazy-load Plotly, SheetJS, DuckDB, and advanced analysis modules.
- Debounce search and filter input.
- Memoize derived datasets and chart data.
- Limit plotted points with an explicit aggregation or sampling message.
- Add dataset-size warnings.
- Monitor bundle size in CI.

### Acceptance criteria

- Core workflows are keyboard usable.
- No major accessibility violations remain in automated audits.
- Large dataset operations keep the UI responsive.
- Initial bundle excludes optional heavy features.
- Loading, empty, error, and success states are present for every async operation.

## 7. Cross-feature contracts

### Analysis contract

All analysis methods should continue using the existing analysis registry pattern. New methods must return:

- Input metadata.
- Structured result values.
- Warnings.
- Assumption checks.
- Sample sizes.
- Method metadata.
- Visualization-ready data when relevant.

This keeps the current statistical policies enforceable as new analyses are added.

### Visualization contract

Chart renderers should accept normalized data and a configuration object. The chart workspace, dashboard widgets, case studies, and reports should all reuse the same renderers.

### Export contract

Every exportable artifact should declare:

```ts
interface ExportArtifact {
  id: string
  type: 'chart' | 'table' | 'dashboard' | 'report' | 'dataset' | 'project'
  name: string
  createdAt: string
  sourceProjectId?: string
}
```

## 8. Recommended implementation phases

### Phase 0: Architecture foundation

- Introduce `ProjectDocument` and `schemaVersion`.
- Separate raw dataset from working dataset.
- Add transformation step types.
- Add persistence interfaces.
- Preserve existing chart, spreadsheet, and analysis behavior.

### Phase 1: First complete vertical slice

Implement one end-to-end churn case study:

```text
Sample dataset
  -> data-quality profile
  -> cleaning step
  -> SQL query
  -> KPI and chart
  -> written finding
  -> HTML report
  -> saved project
```

This validates the architecture before building every feature.

### Phase 2: Data workflow

- Full cleaning workspace.
- Undo/replay transformation pipeline.
- IndexedDB/file-backed project save/load and project lists.
- SQL query history and saved queries.

### Phase 3: Communication workflow

- Dashboard builder.
- Report editor.
- HTML and print export.
- Reusable chart/widget renderers.

### Phase 4: Advanced analysis

- Time-series workspace.
- Rolling metrics.
- Anomaly detection.
- Baseline forecasting.

### Phase 5: Quality and portfolio polish

- Accessibility audit.
- Performance profiling.
- Responsive layout.
- Error recovery.
- Documentation and screenshots.
- End-to-end workflow tests.

## 9. Testing strategy

### Unit tests

- Transformation operations.
- Dataset validation.
- SQL result normalization.
- Time-series calculations.
- Project migrations.
- Dashboard serialization.
- Report serialization.

### Integration tests

- Import to cleaned dataset.
- Cleaned dataset to SQL result.
- SQL result to dashboard widget.
- Dashboard to report.
- Save and reload project.

### Browser tests

- Guided case-study completion.
- Keyboard-only navigation.
- Import and export flows.
- Large dataset loading.
- Error and recovery states.

### Regression requirements

The current chart, spreadsheet, and statistical-analysis tests must remain passing while the new layers are introduced.

## 10. Non-goals for the first release

Do not initially build:

- Cloud accounts or multi-user collaboration.
- Server-side data storage.
- Complex machine-learning forecasting.
- Automatic AI-generated conclusions.
- Full Power BI or Tableau compatibility.
- Every possible statistical test.

These add complexity without improving the first portfolio milestone as much as a complete, reproducible analyst workflow.

## 11. Definition of a 10/10 portfolio release

The release is ready when a reviewer can:

1. Open ScatterLab and understand the purpose immediately.
2. Start a realistic business case study.
3. Inspect and clean messy data.
4. Run SQL queries.
5. Perform an appropriate analysis with visible assumptions.
6. Build a dashboard.
7. Write findings and recommendations.
8. Export a polished report.
9. Save the project and reopen it later.
10. Complete the workflow with keyboard and without confusing errors.

The most valuable first milestone is therefore not eight independent features. It is one complete, polished vertical slice connecting all of them.

## 12. Phase 1 implementation status

Phase 1 now delivers a finishable guided case-study MVP:

- A built-in customer-churn case study is available from the `Case Study` workspace.
- The case study includes business context and six guided steps.
- A quality profiler reports row count, column count, missing cells, duplicate rows, detected types, and unique values.
- The cleaning step fills the missing `Region` value with `Unknown` through the existing spreadsheet data mutation path.
- The case study can open the existing Spreadsheet, SQL, Chart, and Statistical Analysis workspaces with the sample data loaded.
- Case-study progress is held in application state and resets when a new dataset is imported.
- The raw dataset baseline remains separate from the working dataset, so the case-study cleaning step can be reset safely.
- Exploration and comparison steps have explicit actions and completion states.
- The user can write a finding based on the evidence.
- The case study computes a churn rate and group-level averages for monthly spend, support tickets, and tenure.
- A self-contained HTML case-study report can be downloaded from the completed workflow.
- The SQL workspace runs a documented browser-local subset of `SELECT`, `WHERE`, `GROUP BY`, `COUNT`, `AVG`, `SUM`, `ORDER BY`, and `LIMIT`.
- The case-study findings and cleaned working dataset can be saved and reloaded through browser-local project storage.

### Phase 1 files

- `src/features/case-study/CaseStudyWorkspace.tsx`: guided case-study UI and progress actions.
- `src/features/case-study/caseStudies.ts`: churn case-study definition and deterministic sample dataset.
- `src/features/case-study/churnInsights.ts`: churn metrics, descriptive insight, and report data.
- `src/domain/datasets/dataQuality.ts`: reusable dataset-quality profiling logic.
- `src/features/sql-workspace/simpleSql.ts`: deterministic local SQL execution for the Phase 1 subset.
- `src/features/sql-workspace/SqlWorkspace.tsx`: SQL editor and result table.
- `src/infrastructure/persistence/localProjectStorage.ts`: browser-local Phase 1 project snapshot storage.
- `src/store.ts`: case-study progress and workspace integration.
- `src/components/app-shell/WorkspaceTabs.tsx`: Case Study workspace navigation.

### Deferred from the full vertical slice

The following remain intentionally deferred to later phases:

- Full SQL engine, query history, and saved query library. Phase 1 uses a deliberately small local SQL subset.
- Dashboard composition.
- General report editor and reusable report export workflow. The current export is specific to the churn case study.
- IndexedDB/file-backed project repository and multi-project management. Phase 1 provides one local browser snapshot.
- Time-series analysis.

The current implementation establishes the user journey and data-quality contract that those features will consume. Phase 1 is complete as a local, reproducible portfolio slice; production-grade persistence, reusable reports/dashboards, and advanced analysis remain later phases.

## 13. Phase 2 implementation status

Phase 2 expands the vertical slice into a reusable local data-preparation workflow:

- The Cleaning workspace records typed transformation steps for filling missing values, renaming columns, removing duplicates, filtering rows, changing types, and removing columns.
- Transformations can be enabled or disabled and replayed from the immutable raw dataset, making the working result reproducible.
- Project snapshots are stored under versioned local-storage keys, with a project list and reload path available from the case-study landing view.
- SQL executions are retained as a local history of the most recent queries and can be loaded back into the editor.

### Phase 2 files

- `src/features/cleaning-workspace/CleaningWorkspace.tsx`: reusable cleaning controls and transformation history.
- `src/domain/transformations/applyTransformation.ts`: transformation execution and replay engine.
- `src/infrastructure/persistence/localProjectStorage.ts`: local project list, save, and load adapter.
- `src/features/sql-workspace/SqlWorkspace.tsx`: SQL history and saved-query loading.

Phase 2 remains intentionally browser-local. A future persistence hardening step can replace the adapter with IndexedDB or file-backed storage without changing the domain contracts.

## 14. Phase 3 implementation status

Phase 3 adds the communication workflow that turns analysis work into portfolio-ready deliverables:

- The Dashboard workspace composes KPI, chart, table, and finding widgets from the current working dataset.
- Dashboard titles, descriptions, widget removal, local save, HTML export, and print output are supported.
- The Report workspace provides editable title, author, finding, and recommendation sections with a live preview.
- Reports can be saved locally, exported as standalone HTML, or printed to PDF through the browser print dialog.
- Shared renderers centralize HTML escaping, dashboard rendering, report rendering, and download behavior.

### Phase 3 files

- `src/features/dashboard-workspace/DashboardWorkspace.tsx`: dashboard composition and export actions.
- `src/features/report-workspace/ReportWorkspace.tsx`: report editor, preview, and export actions.
- `src/features/communication/renderers.ts`: reusable dashboard/report HTML renderers.

Phase 3 is a local-first communication workflow. Rich drag-and-drop layout, embedded live Plotly charts, and server-backed collaboration remain future enhancements rather than hidden assumptions.

## 15. Phase 4 implementation status

Phase 4 adds a transparent time-series workflow:

- The Time Series workspace identifies date and numeric columns from the current dataset.
- It calculates rolling means and rolling standard deviations over a configurable window.
- It flags global z-score anomalies using a configurable threshold.
- It produces a recursive moving-average baseline forecast for a configurable horizon.
- The workspace labels the forecast as a baseline so users do not confuse it with a production forecasting model.

### Phase 4 files

- `src/features/time-series/TimeSeriesWorkspace.tsx`: time-series controls, observed metrics, anomaly status, and forecast tables.
- `src/features/time-series/timeSeries.ts`: reusable time-series calculations.

Phase 4 intentionally uses simple, explainable methods. Seasonality decomposition, confidence intervals, advanced forecasting models, and interactive time-series charts remain candidates for a later analytics enhancement.

## 16. Phase 5 implementation status

Phase 5 completes the portfolio-release polish layer:

- A top-level React error boundary now replaces a blank screen with a recoverable error page and reload action.
- Statistical Analysis is lazy-loaded so the initial application route does not eagerly load its heaviest analysis module. Plotly is behind the shared `LazyPlot` boundary and XLSX parsing is behind a second `excelParser` boundary, so neither is downloaded until the relevant interaction.
- Workspace navigation supports horizontal overflow on narrow screens, active-page semantics, visible keyboard focus, and reduced-motion preferences.
- The communication, cleaning, SQL, and time-series workspaces retain responsive layouts and explicit empty/error states.
- Dashboard chart widgets render real Plotly traces from the working dataset, with categorical grouping where available.
- Dashboard widgets can be reordered by drag-and-drop and resized across one to three grid columns.
- Saved SQL history can be inserted as a dashboard result widget and is re-evaluated against the current dataset; an analysis widget provides a compact numeric descriptive summary.
- The `Current chart` dashboard action captures the active Chart workspace X/Y/group/label selections, while `Open in Chart`, `Open in Analysis`, and `Open in SQL` actions return users to the source workspace.
- Table widgets now show a bounded preview of the current working dataset instead of a placeholder.
- A cross-feature workflow test covers cleaning → SQL → time-series → dashboard → report output.

### Phase 5 files

- `src/components/common/ErrorBoundary.tsx`: recoverable render-error surface.
- `src/main.tsx`: application error-boundary integration.
- `src/index.css` and `src/App.css`: focus, reduced-motion, responsive navigation, and recovery styling.
- `src/phase5-workflow.test.ts`: cross-feature workflow regression coverage.

Additional performance files:

- `src/components/common/LazyPlot.tsx`: shared deferred Plotly loader used by chart and dashboard workspaces.
- `src/utils/excelParser.ts`: deferred XLSX parser boundary.

### Performance verification

The production build was measured after the split with `npm run build`: initial CSS was 40.62 kB (7.91 kB gzip), the initial application chunk was 379.42 kB (114.89 kB gzip), XLSX was 488.37 kB (159.82 kB gzip) and deferred until Excel import, Plotly GL2D was 1,424.77 kB (476.35 kB gzip) and deferred until a chart or Plotly-based analysis is opened, and Statistical Analysis was 149.82 kB (39.43 kB gzip) and deferred until that workspace is selected.

The Vite warning for the large XLSX/Plotly artifacts is a deferred-chunk warning, not an initial-route download. In DevTools Network/Performance, the expected sequence is: initial load has no `xlsx` or `plotly-gl2d` request; Excel import or a chart produces one lazy request; resizing/reordering does not trigger another bundle download.

## 17. Cleaning quality improvements

The Cleaning workspace now covers a safer analyst baseline:

- Missing-value strategies: explicit value, mean, median, and mode.
- Type conversion that preserves missing values instead of coercing them to zero.
- Text trimming and category-case normalization.
- Dropping rows missing a selected required field.
- Quality signals for blank rows, invalid numeric cells, duplicate rows, missing cells, and constant columns.
- Source-row lineage remains correct after filtering and deduplication.

The next production-grade cleaning candidates are schema/format rules (date parsing, regex validation, range constraints), referential-integrity checks against lookup tables, and an explicit review of outliers before winsorizing or removing them. These should remain opt-in because cleaning decisions are domain-specific.

## 18. Spreadsheet cleaning layout

Cleaning is now contextual to the Spreadsheet workspace. The Chart workspace keeps the Data/Variables sidebar for chart assignments, while Spreadsheet replaces it with a Cleaning sidebar containing the selected column, missing-value actions, text/category standardization, duplicate handling, quality checks, transformation history, and reset controls. The spreadsheet grid remains the primary surface for inspecting the resulting data.

The cleaning sidebar also supports placeholder normalization: users can replace an exact value such as `-` in the selected column with a blank/missing value or a standard label such as `Unknown`. This is recorded as a replayable transformation, so it participates in quality checks, later fills, history toggles, and reset behavior. Cleaning action buttons use stronger contrast, borders, focus states, and primary/danger treatments so the available actions are easier to scan.

The standalone Cleaning tab was removed from the workspace navigation to avoid two competing cleaning surfaces. Existing internal requests for the legacy `cleaning` workspace are redirected to Spreadsheet, preserving compatibility while presenting one canonical cleaning workflow.

The remaining Vite bundle-size notice is from the separately lazy-loaded Plotly and XLSX artifacts; the application’s initial route avoids loading the statistical-analysis module until it is selected.
