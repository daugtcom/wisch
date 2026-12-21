export type DiagnosticSeverity = 'error' | 'warning';

export interface Diagnostic {
  severity: DiagnosticSeverity;
  code: string;
  message: string;
  line?: number; // 1-based line number in original file
  path?: string; // filename
}

export interface Settings {
  profile: string | null;
  theme: string;
  layout: string;
  locale: string;
  title: string;
  date: string;
  template: string;
}

export interface ParsedDocument {
  data: Record<string, any>;
  settings: Settings;
  body: string;
  bodyStartLine: number;
  label: string;
  diagnostics: Diagnostic[];
  yamlDocument: import('yaml').Document | null;
}