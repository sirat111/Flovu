// Erfassungsvorlage und Umwandler Excel → CSV für `pnpm onboard`. Nur für Werkzeuge auf dem Rechner des Betreibers und
// die Vorführung; nie Teil der ausgelieferten App.
export { CONVERT_ISSUE_TEXT, convertWorkbook } from './convert.js';
export type { ConvertedFile, ConvertIssue, ConvertResult } from './convert.js';
export { FILL_ISSUE_TEXT, fillWorkbook } from './fill.js';
export type { FillIssue, FillResult } from './fill.js';
export { SAMPLE_RESTAURANT, SAMPLE_RESTAURANT_NAME } from './sample-restaurant.js';
export { DATA_SHEETS, filledWorkbook, templateWorkbook } from './sheets.js';
export type { CustomerCsv, SheetContent } from './sheets.js';
export { writeFolder } from './write-folder.js';
