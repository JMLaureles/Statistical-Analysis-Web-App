# ScatterLab

ScatterLab is a browser-based data exploration app with Chart and Spreadsheet workspaces.
Import or paste tabular data, explore it with a configurable scatter plot, filters and search,
or edit the dataset directly in the spreadsheet. Spreadsheet edits are shared with the chart.

## Workspaces and history

- Chart tools include axis and appearance settings, filters, search, and a data table.
- Spreadsheet supports cell editing, range selection, copy/paste, clearing, and row/column edits.
- Undo and redo are scoped to the active workspace. A newly imported dataset is the history
  baseline, so undo cannot remove the import itself.
- Large spreadsheet datasets use row virtualization; Plotly and Excel parsing are loaded on demand.

## Development

```sh
npm install
npm run dev
npm run lint
npm test
npm run build
```

`npm test` runs focused tests for data parsing/filtering, spreadsheet operations, and workspace undo.
