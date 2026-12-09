import React from 'react';
import { useLocation, Link } from 'react-router-dom';
import { useBoat } from '../context/BoatContext';
import '../App.css';

// Small mode pill in the header (read-only). The unusual state (simulation) stands out in amber.
const pillBase = {
  display: 'inline-flex', alignItems: 'center', padding: '4px 12px', borderRadius: '999px',
  fontSize: '12px', fontWeight: 700, letterSpacing: '0.06em', border: '1px solid', whiteSpace: 'nowrap'
};
const pillLive = { background: '#eff6ff', color: '#1d4ed8', borderColor: '#bfdbfe' };
const pillSim = { background: '#fef3c7', color: '#92400e', borderColor: '#fcd34d' };

const Layout = ({ children }) => {
  const location = useLocation();
  const { isConnected, simulationMode } = useBoat();

  return (
    <div className="app">
      {/* Updated Header with larger padding and height */}
      <header className="header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '15px 30px', minHeight: '70px' }}>
        
        {/* LEFT SIDE: Grouping the Logo and Navigation together */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '50px' }}>
          
          <div className="header-brand">
            {/* Removed the manual emoji, your CSS handles the icon! */}
            <h1 style={{ margin: 0, fontSize: '26px' }}>BoatTracker</h1>
          </div>

          <nav className="nav-top" style={{ display: 'flex', gap: '25px', fontSize: '16px' }}>
            <Link to="/" className={`nav-btn ${location.pathname === '/' ? 'active' : ''}`} style={{ textDecoration: 'none', color: location.pathname === '/' ? '#3b82f6' : '#64748b', fontWeight: location.pathname === '/' ? 'bold' : 'normal' }}>
              Home
            </Link>
            <Link to="/setpoint" className={`nav-btn ${location.pathname === '/setpoint' ? 'active' : ''}`} style={{ textDecoration: 'none', color: location.pathname === '/setpoint' ? '#3b82f6' : '#64748b', fontWeight: location.pathname === '/setpoint' ? 'bold' : 'normal' }}>
              Setpoint
            </Link>
            <Link to="/history" className={`nav-btn ${location.pathname === '/history' ? 'active' : ''}`} style={{ textDecoration: 'none', color: location.pathname === '/history' ? '#3b82f6' : '#64748b', fontWeight: location.pathname === '/history' ? 'bold' : 'normal' }}>
              History
            </Link>
            <Link to="/archive" className={`nav-btn ${location.pathname === '/archive' ? 'active' : ''}`} style={{ textDecoration: 'none', color: location.pathname === '/archive' ? '#3b82f6' : '#64748b', fontWeight: location.pathname === '/archive' ? 'bold' : 'normal' }}>
              Archives
            </Link>
          </nav>

        </div>

        {/* RIGHT SIDE: mode pill + connection status */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
          <span
            title={simulationMode
              ? 'Simulation: a fake boat is running, no hardware data'
              : 'Live: positions come from the real boat'}
            style={{ ...pillBase, ...(simulationMode ? pillSim : pillLive) }}
          >
            {simulationMode ? 'SIMULATION' : 'LIVE'}
          </span>
          <div className="system-status" style={{ fontSize: '15px' }}>
            <span className={`status-indicator ${!isConnected ? 'disconnected' : ''}`}></span>
            <span>{isConnected ? 'ONLINE' : 'OFFLINE'}</span>
          </div>
        </div>
        
      </header>

      {/* Main Content Area */}
      <main className="main-content">
        {children}
      </main>
    </div>
  );
};

export default Layout;