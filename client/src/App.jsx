import React, { useState, useEffect, lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import axios from 'axios';
import PublicDashboard from './pages/PublicDashboard';
import './index.css';

const LandingPage = lazy(() => import('./pages/LandingPage'));
const LoginPage = lazy(() => import('./pages/LoginPage'));
const PrivateDashboard = lazy(() => import('./pages/PrivateDashboard'));
const TwoFactorPage = lazy(() => import('./pages/TwoFactorPage'));
const RestrictedDashboard = lazy(() => import('./pages/RestrictedDashboard'));
const MessagingPage = lazy(() => import('./pages/MessagingPage'));
const SupportPage = lazy(() => import('./pages/SupportPage'));
const ProfilePage = lazy(() => import('./pages/ProfilePage'));
const MemoriesPage = lazy(() => import('./pages/MemoriesPage'));

axios.defaults.baseURL = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1' ? 'http://localhost:5000' : window.location.origin;


const App = () => {
  const [user, setUser] = useState(() => {
    try {
      const savedUser = localStorage.getItem('user');
      return savedUser ? JSON.parse(savedUser) : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    // Automatic website visit tracking for all admin bot notifications
    const token = localStorage.getItem('token');
    try {
      axios.post('/api/track-visit', {
        path: window.location.pathname,
        referrer: document.referrer || null
      }, token ? { headers: { Authorization: `Bearer ${token}` } } : {}).catch(() => {});
    } catch (e) {}

    if (token) {
      axios.get('/api/auth/me', {
        headers: { Authorization: `Bearer ${token}` }
      }).then(({ data }) => {
        if (data?.user) {
          setUser(data.user);
          localStorage.setItem('user', JSON.stringify(data.user));
        }
      }).catch(err => {
        if (err.response?.status === 401 && (err.response?.data?.error?.includes('terminated') || err.response?.data?.error?.includes('Invalid token'))) {
          localStorage.removeItem('token');
          localStorage.removeItem('user');
          setUser(null);
        }
      });
    }
  }, []);

  return (
    <Router>
      <Suspense fallback={<div style={{ minHeight: '100vh', background: '#f8fafc' }} />}>
        <Routes>
          <Route path="/" element={<PublicDashboard user={user} setUser={setUser} />} />
          <Route path="/landing" element={<LandingPage user={user} />} />

          <Route path="/login" element={!user ? <LoginPage setUser={setUser} /> : <Navigate to={user.restricted ? "/" : "/private"} />} />
          <Route path="/mfa" element={<TwoFactorPage setUser={setUser} />} />
          <Route 
            path="/restricted" 
            element={<Navigate to="/" />} 
          />
          <Route 
            path="/private" 
            element={
              user && !user.restricted 
              ? <PrivateDashboard user={user} setUser={setUser} /> 
              : <Navigate to="/" />
            } 
          />
          <Route 
            path="/messaging" 
            element={
              user && (user.role === 'authorized' || user.role === 'super_admin' || user.role === 'admin') 
              ? <MessagingPage user={user} /> 
              : <Navigate to="/login" />
            } 
          />
          <Route path="/public-dashboard" element={<PublicDashboard user={user} setUser={setUser} />} />
          <Route 
            path="/profile/:id" 
            element={user ? <ProfilePage currentUser={user} /> : <Navigate to="/login" />} 
          />
          <Route 
            path="/memories" 
            element={user ? <MemoriesPage user={user} /> : <Navigate to="/login" />} 
          />
          <Route path="/support/:type" element={<SupportPage user={user} />} />

        </Routes>
      </Suspense>
    </Router>
  );
};

export default App;
