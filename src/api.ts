/** 每台设备一个随机访客令牌，用于记住"这台设备已解锁哪些测试" */
export function visitorToken() {
  let v = localStorage.getItem('vt');
  if (!v) {
    const b = new Uint8Array(24);
    crypto.getRandomValues(b);
    v = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    localStorage.setItem('vt', v);
  }
  return v;
}

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: opts.method || (opts.body ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', 'x-visitor': visitorToken() },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error || 'error', data.message || '请求失败');
  return data as T;
}

export const yuan = (fen: number, zero = '免费') => (fen === 0 ? zero : '¥' + (fen / 100).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1'));

export type TestSummary = { id: string; title: string; description: string; theme: string; price: number; cover: string; question_count: number; unlocked: number };
export type Question = { q: string; options: { text: string; score: number }[] };
export type TestDetail = {
  id: string; title: string; description: string; theme: string; price: number; cover: string;
  unlocked: boolean; adminBypass: boolean; totalQuestions: number; previewCount: number;
  questions: Question[]; results: { min: number; title: string; desc: string }[] | null; changeMode: string;
};
