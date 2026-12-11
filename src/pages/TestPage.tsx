import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, yuan, type TestDetail } from '../api';
import RedeemModal from '../components/RedeemModal';

type Phase = 'intro' | 'quiz' | 'result';

export default function TestPage() {
  const { id = '' } = useParams();
  const [test, setTest] = useState<TestDetail | null>(null);
  const [err, setErr] = useState('');
  const [phase, setPhase] = useState<Phase>('intro');
  const [idx, setIdx] = useState(0);
  const [scores, setScores] = useState<number[]>([]);
  const [modal, setModal] = useState<null | 'enter' | 'preview_end'>(null);

  const load = useCallback(async () => {
    const t = await api<TestDetail>(`/api/tests/${id}`);
    setTest(t);
    return t;
  }, [id]);

  useEffect(() => {
    load()
      .then((t) => { if (!t.unlocked) setModal('enter'); })
      .catch((e) => setErr(e.message));
  }, [load]);

  if (err) return <p className="error">{err}。<Link to="/">返回首页</Link></p>;
  if (!test) return <p className="muted">加载中…</p>;

  const start = () => { setIdx(0); setScores([]); setPhase('quiz'); };

  const answer = (score: number) => {
    const next = [...scores.slice(0, idx), score];
    setScores(next);
    const n = idx + 1;
    if (n >= test.totalQuestions) return setPhase('result');
    if (n >= test.questions.length) return setModal('preview_end'); // 试做题已做完，需要付费
    setIdx(n);
  };

  const onUnlocked = async (startNow: boolean) => {
    setModal(null);
    const t = await load();
    if (phase === 'quiz' && scores.length > 0) {
      setIdx(scores.length); // 试做后解锁：接着做下一题
    } else if (startNow) {
      start();
    }
    void t;
  };

  const total = scores.reduce((a, b) => a + b, 0);
  const result = test.results ? [...test.results].sort((a, b) => b.min - a.min).find((r) => total >= r.min) : null;
  const q = test.questions[idx];

  return (
    <div className="test-page">
      {phase === 'intro' && (
        <section className="panel center">
          <div className="cover big">{test.cover}</div>
          <h1>{test.title}</h1>
          <p className="muted">{test.description}</p>
          <p className="small muted">
            {test.theme} · {test.totalQuestions} 题 · {test.unlocked && test.price > 0 ? '已解锁' : yuan(test.price)}
            {test.adminBypass && <span className="tag warn">管理员免兑换</span>}
          </p>
          {test.unlocked ? (
            <button className="btn primary" onClick={start}>开始测试</button>
          ) : (
            <div className="actions col narrow">
              <button className="btn primary" onClick={() => setModal('enter')}>输入兑换码解锁</button>
              {test.previewCount > 0 && <button className="btn" onClick={start}>免费试做前 {test.previewCount} 题</button>}
            </div>
          )}
        </section>
      )}

      {phase === 'quiz' && q && (
        <section className="panel">
          <div className="progress"><div style={{ width: `${(idx / test.totalQuestions) * 100}%` }} /></div>
          <p className="small muted">
            第 {idx + 1} / {test.totalQuestions} 题{!test.unlocked && <span className="tag">免费试做</span>}
          </p>
          <h2>{q.q}</h2>
          <div className="options">
            {q.options.map((o, i) => (
              <button key={i} className="btn option" onClick={() => answer(o.score)}>{o.text}</button>
            ))}
          </div>
          {idx > 0 && <button className="btn ghost small" onClick={() => setIdx(idx - 1)}>上一题</button>}
        </section>
      )}

      {phase === 'result' && (
        <section className="panel center">
          <p className="muted">你的测试结果</p>
          <h1>{result?.title ?? '完成'}</h1>
          <p>{result?.desc}</p>
          <p className="small muted">总分 {total}</p>
          <div className="actions">
            <button className="btn" onClick={start}>再测一次</button>
            <Link className="btn primary" to="/">更多测试</Link>
          </div>
        </section>
      )}

      {modal && (
        <RedeemModal
          test={test}
          reason={modal}
          onUnlocked={onUnlocked}
          onPreview={() => { setModal(null); start(); }}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}
