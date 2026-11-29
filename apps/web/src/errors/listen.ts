import { startErrorReporting } from "./report";

// window の error・unhandledrejection を集め始める（docs/specs/T-18-client-errors.md「2.」）。
// main.tsx で zodConfig の直後に読み、Service Worker の登録（sw_register）より前に登録する
startErrorReporting();
