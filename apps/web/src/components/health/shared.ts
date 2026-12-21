export type Severity = 'high' | 'medium' | 'low' | 'info';
export interface HealthFix { transform?: string; options?: Record<string, unknown>; panel?: string; tool?: string; url: string }
export interface Finding { id: string; severity: Severity; count: number; items: string[]; message: string; hint: string; fix: HealthFix | null }
export interface Report { wiki: string; title: string; exists: boolean; revid: number; ns: number; qid: string | null; length: number; prose: number; score: number; findings: Finding[]; checked: string[]; notes: string[] }
export interface FixPreview { title: string; revid: number; oldText: string; text: string; changed: boolean; changes: { kind: string; from: string; to: string }[]; summary: string; notes: string[]; diff: string }
export interface Row { title: string; state: 'waiting' | 'done' | 'error'; report: Report | null; error: string }

export const SEVERITY: Record<Severity, { label: string; icon: string; wm: 'red' | 'blue' | 'green'; badge: string }> = {
  high: { label: 'High', icon: 'alert-octagon', wm: 'red', badge: 'bg-red-lt' },
  medium: { label: 'Medium', icon: 'alert-triangle', wm: 'red', badge: 'bg-orange-lt' },
  low: { label: 'Low', icon: 'info-circle', wm: 'blue', badge: 'bg-blue-lt' },
  info: { label: 'Note', icon: 'info-square-rounded', wm: 'blue', badge: 'bg-azure-lt' },
};

export function scoreLook(score: number): { wm: 'red' | 'blue' | 'green'; word: string; icon: string } {
  if (score >= 80) return { wm: 'green', word: 'Good', icon: 'heart' };
  if (score >= 50) return { wm: 'blue', word: 'Fair', icon: 'heart-half' };
  return { wm: 'red', word: 'Poor', icon: 'heart-broken' };
}

export const countBy = (r: Report | null, sev: Severity) => (r ? r.findings.filter((f) => f.severity === sev).length : 0);
