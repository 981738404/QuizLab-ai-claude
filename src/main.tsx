import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Link } from 'react-router-dom';
import Home from './pages/Home';
import TestPage from './pages/TestPage';
import Admin from './pages/Admin';
import './styles.css';

function App() {
  return (
    <BrowserRouter>
      <header className="topbar">
        <Link to="/" className="brand">🧩 QuizLab</Link>
      </header>
      <main className="container">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/t/:id" element={<TestPage />} />
          <Route path="/admin" element={<Admin />} />
          <Route path="*" element={<p className="muted">页面不存在。<Link to="/">返回首页</Link></p>} />
        </Routes>
      </main>
    </BrowserRouter>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
