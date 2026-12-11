import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, yuan } from '../api';

const fmt = (ts?: number | null) => (ts ? new Date(ts * 1000).toLocaleString() : '-');
const STATUS: Record<string, string> = { active: '可用', used: '已用完', void: '已作废' };

export default function Admin() {
  const [admin, setAdmin] = useState<boolean | null>(null);
  useEffect(() => { api<{ admin: boolean }>('/api/admin/me').then((d) => setAdmin(d.admin)); }, []);
  if (admin === null) return <p className="muted">加载中…</p>;
  return admin ? <Dashboard onLogout={() => setAdmin(false)} /> : <Login onOk={() => setAdmin(true)} />;
}

function Login({ onOk }: { onOk: () => void }) {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const submit = async () => {
    setErr('');
    try { await api('/api/admin/login', { body: { password: pw } }); onOk(); }
    catch (e) { setErr(e instanceof ApiError ? e.message : '登录失败'); }
  };
  return (
    <section className="panel narrow-panel">
      <h2>超级管理员登录</h2>
      <input className="input" type="password" placeholder="管理员密码" value={pw}
        onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
      {err && <p className="error">{err}</p>}
      <button className="btn primary" onClick={submit}>登录</button>
      <p className="small muted">当前为单一密码登录，仅供测试阶段使用。</p>
    </section>
  );
}

function Dashboard({ onLogout }: { onLogout: () => void }) {
  const [tab, setTab] = useState<'keys' | 'unlocks' | 'tests'>('keys');
  const logout = async () => { await api('/api/admin/logout', { body: {} }); onLogout(); };
  return (
    <>
      <div className="admin-head">
        <h2>管理后台</h2>
        <button className="btn ghost small" onClick={logout}>退出登录</button>
      </div>
      <p className="small muted">登录状态下打开任意付费测试都可直接做题（管理员免兑换），方便你测试。</p>
      <div className="tabs">
        {([['keys', '兑换码'], ['unlocks', '兑换记录'], ['tests', '测试管理']] as const).map(([k, l]) => (
          <button key={k} className={'chip' + (tab === k ? ' on' : '')} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      {tab === 'keys' && <Keys />}
      {tab === 'unlocks' && <Unlocks />}
      {tab === 'tests' && <Tests />}
    </>
  );
}

function Keys() {
  const [keys, setKeys] = useState<any[]>([]);
  const [status, setStatus] = useState('');
  const [face, setFace] = useState('9.9');
  const [count, setCount] = useState('5');
  const [note, setNote] = useState('');
  const [fresh, setFresh] = useState<{ batch: string; faceValue: number; codes: string[] } | null>(null);
  const [err, setErr] = useState('');

  const load = useCallback(() => {
    api<{ keys: any[] }>('/api/admin/keys' + (status ? `?status=${status}` : '')).then((d) => setKeys(d.keys));
  }, [status]);
  useEffect(load, [load]);

  const gen = async () => {
    setErr('');
    try {
      const r = await api<any>('/api/admin/keys', { body: { faceValue: Math.round(parseFloat(face) * 100), count: parseInt(count, 10), note } });
      setFresh(r);
      load();
    } catch (e) { setErr(e instanceof ApiError ? e.message : '生成失败'); }
  };
  const voidKey = async (id: number) => {
    if (!window.confirm('确定作废这个兑换码？作废后无法恢复。')) return;
    await api(`/api/admin/keys/${id}/void`, { body: {} });
    load();
  };
  const downloadCsv = () => {
    if (!fresh) return;
    const csv = '兑换码,面值(元),批次\n' + fresh.codes.map((c) => `${c},${fresh.faceValue / 100},${fresh.batch}`).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
    a.download = `keys-${fresh.batch}.csv`;
    a.click();
  };

  return (
    <>
      <section className="panel">
        <h3>批量生成兑换码</h3>
        <div className="form-row">
          <label>面值（元）<input className="input" value={face} onChange={(e) => setFace(e.target.value)} /></label>
          <label>数量<input className="input" value={count} onChange={(e) => setCount(e.target.value)} /></label>
          <label>备注<input className="input" value={note} placeholder="如：小红书渠道" onChange={(e) => setNote(e.target.value)} /></label>
          <button className="btn primary" onClick={gen}>生成</button>
        </div>
        {err && <p className="error">{err}</p>}
        {fresh && (
          <div className="fresh">
            <p className="warn-text">⚠️ 明文兑换码只显示这一次（数据库只存哈希），请立即复制或下载保存。</p>
            <textarea className="input mono" readOnly rows={Math.min(10, fresh.codes.length)} value={fresh.codes.join('\n')} />
            <div className="actions">
              <button className="btn" onClick={() => navigator.clipboard.writeText(fresh.codes.join('\n'))}>复制全部</button>
              <button className="btn" onClick={downloadCsv}>下载 CSV</button>
            </div>
          </div>
        )}
      </section>
      <section className="panel">
        <div className="admin-head">
          <h3>兑换码列表</h3>
          <select className="input auto" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">全部状态</option><option value="active">可用</option><option value="used">已用完</option><option value="void">已作废</option>
          </select>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>ID</th><th>末4位</th><th>面值</th><th>余额</th><th>状态</th><th>使用次数</th><th>批次/备注</th><th>创建</th><th>操作</th></tr></thead>
            <tbody>
              {keys.map((k) => (
                <tr key={k.id}>
                  <td>{k.id}</td><td className="mono">…{k.code_hint}</td><td>{yuan(k.face_value)}</td><td>{yuan(k.balance, '¥0')}</td>
                  <td>{STATUS[k.status]}</td><td>{k.use_count}</td><td className="small">{k.batch}<br />{k.note}</td>
                  <td className="small">{fmt(k.created_at)}</td>
                  <td>{k.status === 'active' && <button className="btn small danger" onClick={() => voidKey(k.id)}>作废</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function Unlocks() {
  const [rows, setRows] = useState<any[]>([]);
  useEffect(() => { api<{ unlocks: any[] }>('/api/admin/unlocks').then((d) => setRows(d.unlocks)); }, []);
  return (
    <section className="panel table-wrap">
      <table>
        <thead><tr><th>时间</th><th>测试</th><th>测试价格</th><th>兑换码</th><th>扣除</th><th>访客</th><th>IP</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="small">{fmt(r.created_at)}</td><td>{r.test_title}</td><td>{yuan(r.test_price)}</td>
              <td className="mono">…{r.code_hint}（{yuan(r.face_value)}）</td><td>{yuan(r.amount, '¥0')}</td>
              <td className="mono small">{r.visitor}</td><td className="small">{r.ip}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className="muted">还没有兑换记录。</p>}
    </section>
  );
}

function Tests() {
  const [rows, setRows] = useState<any[]>([]);
  const load = () => api<{ tests: any[] }>('/api/admin/tests').then((d) => setRows(d.tests));
  useEffect(() => { load(); }, []);
  const patch = async (id: string, body: object) => { await api(`/api/admin/tests/${id}`, { method: 'PATCH', body }); load(); };
  return (
    <section className="panel table-wrap">
      <table>
        <thead><tr><th>ID</th><th>标题</th><th>主题</th><th>题数</th><th>价格（元）</th><th>解锁次数</th><th>上架</th></tr></thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id}>
              <td className="mono small"><a href={`/t/${t.id}`} target="_blank">{t.id}</a></td><td>{t.title}</td><td>{t.theme}</td><td>{t.question_count}</td>
              <td>
                <input className="input price-input" defaultValue={t.price / 100}
                  onBlur={(e) => { const v = Math.round(parseFloat(e.target.value || '0') * 100); if (v !== t.price) patch(t.id, { price: v }); }} />
              </td>
              <td>{t.unlock_count}</td>
              <td><input type="checkbox" checked={!!t.published} onChange={(e) => patch(t.id, { published: e.target.checked })} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small muted">题目内容目前通过 seed/seed.sql 维护，后续可加在线编辑。</p>
    </section>
  );
}
