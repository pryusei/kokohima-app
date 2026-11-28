// Vite の ?raw の取り込み（設定ファイルの中身をテストで確かめるため。src/http/health.test.ts）
declare module "*?raw" {
  const content: string;
  export default content;
}

// Vite の import.meta.glob（許可リストの event がコードに現れることを確かめる。src/shared/log/log.test.ts）
interface ImportMeta {
  glob<T>(patterns: string | string[], options: { query?: string; import?: string; eager: true }): Record<string, T>;
}
