export interface CvSegment { t: string; hl: boolean }
export interface CvSource { url: string; confidence: number; verdict: 'suspected' | 'possible' | 'none'; skipped: boolean; excluded: boolean }
export interface CvResultData { title: string; url: string; oldid: number | null; best: CvSource | null; sources: CvSource[]; article: CvSegment[]; source: CvSegment[]; matched: number; total: number; time: number | null; cached: boolean; checkUrl: string }
