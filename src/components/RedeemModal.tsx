import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError, yuan, type TestDetail } from '../api';

type Check = { outcome: 'exact' | 'higher' | 'lower'; keyValue: number; testPrice: number; changeMode: string; remainingAfter: number };
type Step =
  | { s: 'input' }
  | { s: 'success'; remaining: number }
  | { s: 'higher'; check: Check }
  | { s: 'lower'; check: Check };

/**
 * 付费测试的兑换弹窗。
 * reason = 'enter'：刚打开付费测试；'preview_end'：免费试做的题做完了。
 */
export default function RedeemModal(props: {
  test: TestDetail;
  reason: 'enter' | 'preview_end';
  onUnlocked: (startNow: boolean) => void;
  onPreview: () => void;
  onClose: () => void;
}) {
  const { test, reason } = props;
  const nav = useNavigate();
  const [code, setCode] = useState('');
  const [step, setStep] = useState<Step>({ s: 'input' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const canPreview = reason === 'enter' && test.previewCount > 0;

  const run = async <T,>(fn: () => Promise<T>) => {
    setBusy(true);
    setErr('');
    try {
      return await fn();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : '网络错误，请重试');
    } finally {
      setBusy(false);
    }
  };

  const confirm = () =>
    run(async () => {
      const r = await api<{ remaining: number }>('/api/redeem/confirm', { body: { code, testId: test.id } });
      setStep({ s: 'success', remaining: r.remaining });
    });

  const check = () =>
    run(async () => {
      const c = await api<Check>('/api/redeem/check', { body: { code, testId: test.id } });
      if (c.outcome === 'exact') {
        // 面值正好相等：直接兑换，再问是否开始
        const r = await api<{ remaining: number }>('/api/redeem/confirm', { body: { code, testId: test.id } });
        setStep({ s: 'success', remaining: r.remaining });
      } else {
        setStep({ s: c.outcome, check: c });
      }
    });

  const backHome = () => nav('/');
  const retry = () => { setStep({ s: 'input' }); setCode(''); setErr(''); };

  return (
    <div className="modal-mask">
      <div className="modal" role="dialog" aria-modal="true">
        {step.s === 'input' && (
          <>
            <h3>{reason === 'preview_end' ? '免费试做已结束' : '这是一个付费测试'}</h3>
            <p className="muted">
              「{test.title}」价格 <b>{yuan(test.price)}</b>
              {reason === 'preview_end' ? `，输入兑换码解锁剩余 ${test.totalQuestions - test.previewCount} 题和测试结果。` : '，请输入兑换码解锁。'}
            </p>
            <input
              className="input code"
              placeholder="XXXX-XXXX-XXXX-XXXX"
              value={code}
              autoFocus
              onChange={(e) => setCode(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && code && !busy && check()}
            />
            {err && <p className="error">{err}</p>}
            <div className="actions col">
              <button className="btn primary" disabled={!code || busy} onClick={check}>{busy ? '校验中…' : '兑换'}</button>
              {canPreview && <button className="btn" onClick={props.onPreview}>先免费试做前 {test.previewCount} 题</button>}
              <button className="btn ghost" onClick={backHome}>返回测试首页</button>
            </div>
          </>
        )}

        {step.s === 'success' && (
          <>
            <h3>🎉 兑换成功</h3>
            <p className="muted">「{test.title}」已解锁{step.remaining > 0 ? `，兑换码剩余额度 ${yuan(step.remaining)} 可继续使用` : ''}。是否现在开始测试？</p>
            <div className="actions">
              <button className="btn primary" onClick={() => props.onUnlocked(true)}>开始测试</button>
              <button className="btn" onClick={() => props.onUnlocked(false)}>稍后再说</button>
            </div>
          </>
        )}

        {step.s === 'higher' && (
          <>
            <h3>兑换码面值高于本测试</h3>
            <p className="muted">
              你的兑换码面值 <b>{yuan(step.check.keyValue)}</b>，本测试只需 <b>{yuan(step.check.testPrice)}</b>。
              {step.check.changeMode === 'balance'
                ? `兑换后将扣除 ${yuan(step.check.testPrice)}，剩余 ${yuan(step.check.remainingAfter)} 可继续解锁其他测试。`
                : '兑换后这个兑换码将整张用掉，差额不退。'}
              确定用它解锁这个测试吗？
            </p>
            {err && <p className="error">{err}</p>}
            <div className="actions col">
              <button className="btn primary" disabled={busy} onClick={confirm}>{busy ? '兑换中…' : '确定使用'}</button>
              <button className="btn" onClick={() => nav('/?mode=paid')}>去看看更贵的测试</button>
              <button className="btn ghost" onClick={retry}>换一个兑换码</button>
            </div>
          </>
        )}

        {step.s === 'lower' && (
          <>
            <h3>余额不足</h3>
            <p className="muted">
              你的兑换码面值 <b>{yuan(step.check.keyValue)}</b>，本测试需要 <b>{yuan(step.check.testPrice)}</b>，还差{' '}
              <b>{yuan(step.check.testPrice - step.check.keyValue)}</b>。请联系我们获取更高面值的兑换码（补充值）。
            </p>
            <p className="small muted">这个兑换码没有被消耗，可以用在价格不超过 {yuan(step.check.keyValue)} 的测试上。</p>
            <div className="actions col">
              {canPreview && <button className="btn primary" onClick={props.onPreview}>免费试做前 {test.previewCount} 题</button>}
              <button className="btn" onClick={retry}>换一个兑换码</button>
              <button className="btn ghost" onClick={backHome}>返回测试首页</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
