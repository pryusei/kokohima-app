export declare const GACHA_JS_GZIP_LIMIT: number;
export declare function gachaScriptUrls(html: string): string[];
export declare function gachaDistProblems(input: { pages: Map<string, string>; ids: number[]; jsGzipBytes: number | null }): string[];
export declare function isOwnOrigin(url: string): boolean;
