import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, yuan, type TestSummary } from '../api';

export default function Home() {
  const [tests, setTests] = useState<TestSummary[] | null>(null);
  const [err, setErr] = useState('');
  const [sp, setSp] = useSearchParams();
  const mode = sp.get('mode') || 'all'; // all | free | paid
  const theme = sp.get('theme') || '全部';

  useEffect(() => {
    api<{ tests: TestSummary[] }>('/api/tests').then((d) => setTests(d.tests)).catch((e) => setErr(e.message));
  }, []);

  const themes = useMemo(() => ['全部', ...new Set((tests || []).map((t) => t.theme))], [tests]);
  const shown = (tests || []).filter(
    (t) => (mode === 'all' || (mode === 'free' ? t.price === 0 : t.price > 0)) && (theme === '全部' || t.theme === theme),
  );
  const setParam = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    n.set(k, v);
    setSp(n, { replace: true });
  };

  return (
    <>
      <section className="filters">
        <div className="filter-row">
          <span className="filter-label">付费模式</span>
          {[['all', '全部'], ['free', '免费'], ['paid', '付费']].map(([v, l]) => (
            <button key={v} className={'chip' + (mode === v ? ' on' : '')} onClick={() => setParam('mode', v)}>{l}</button>
          ))}
        </div>
        <div className="filter-row">
          <span className="filter-label">主题</span>
          {themes.map((t) => (
            <button key={t} className={'chip' + (theme === t ? ' on' : '')} onClick={() => setParam('theme', t)}>{t}</button>
          ))}
        </div>
      </section>
      {err && <p className="error">{err}</p>}
      {!tests && !err && <p className="muted">加载中…</p>}
      <section className="grid">
        {shown.map((t) => (
          <Link key={t.id} to={`/t/${t.id}`} className="card">
            <div className="cover">{t.cover}</div>
            <div className="card-body">
              <h3>{t.title}</h3>
              <p className="muted small">{t.description}</p>
              <div className="card-meta">
                <span className="tag">{t.theme}</span>
                <span className="small muted">{t.question_count} 题</span>
                <span className={'price' + (t.price === 0 ? ' free' : '')}>{t.unlocked ? '已解锁' : yuan(t.price)}</span>
              </div>
            </div>
          </Link>
        ))}
      </section>
      {tests && shown.length === 0 && <p className="muted">这个分类下还没有测试。</p>}
    </>
  );
}
