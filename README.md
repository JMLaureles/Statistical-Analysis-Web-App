# ScatterLab

ScatterLab is a browser-based data analysis workspace for exploring datasets, cleaning messy values, writing SQL, building visualizations, and documenting findings. Data is processed locally in the browser, making it useful for portfolio projects, learning, and rapid exploratory analysis.

## What you can do

### Chart

- Build interactive Plotly charts from selected X, Y, group, label, size, and shape variables.
- Filter and search observations.
- Inspect the data table, zoom or pan charts, and export chart images.
- Use the Chart sidebar for dataset summaries, variable discovery, and chart assignments.

### Spreadsheet and cleaning

- Edit cells, select ranges, copy/paste, add or remove rows and columns, and rename columns.
- Clean data beside the spreadsheet without switching to a separate cleaning workspace.
- Fill missing values with an explicit value, mean, median, or most common value.
- Replace placeholders such as `-`, `N/A`, or other exact values with a blank/missing value or a standard label such as `Unknown`.
- Trim whitespace, normalize category casing, drop incomplete rows, and remove duplicates.
- Review quality checks for missing cells, duplicates, invalid numbers, blank rows, and constant columns.
- Review, disable, replay, or reset cleaning transformations through the history panel.

### Analysis and delivery

- Run descriptive statistics and statistical analysis workflows.
- Explore data with the SQL workspace and reuse saved SQL results.
- Build dashboards with analytical widgets and charts sourced from datasets, SQL results, or analyses.
- Create reports with narrative findings and exportable results.
- Analyze dated data with time-series summaries and visualizations.
- Follow a guided Customer Churn case study using sample data to practice a realistic analyst workflow.

## Typical workflow

1. Paste a spreadsheet range or import a CSV/XLSX file.
2. Inspect variables and quality signals in **Spreadsheet**.
3. Replace placeholders such as `-`, handle missing values, standardize text, and remove duplicates.
4. Build a chart or run an analysis.
5. Save useful SQL results or analyses to the Dashboard.
6. Explain the result in Report and export the finished work.

The Customer Churn case study is an instructional sample dataset and workflow. It is not a live customer-retention system and should be replaced with a real, permissioned dataset for production decisions.

## Privacy and limitations

- Imported data stays in the browser unless you explicitly export or share it.
- The app is currently client-side and does not provide multi-user collaboration, server-side storage, authentication, or production data governance.
- Large files may require additional browser memory; XLSX parsing and Plotly are loaded on demand to reduce initial load cost.

## Development

```sh
npm install
npm run dev
npm run lint
npm test
npm run build
```

`npm test` runs the Vitest suite for data parsing, transformations, spreadsheet operations, analysis, and workspace state. The project also supports standalone runtime validation through the TypeScript runtime-validation workflow.

## Project documentation

- [Product architecture](docs/scatterlab-product-architecture.md)
