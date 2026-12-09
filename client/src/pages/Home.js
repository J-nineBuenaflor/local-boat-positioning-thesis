import React, { useState, useEffect } from 'react';
import { useBoat } from '../context/BoatContext';
import CartesianPlane from '../components/MapView';
import ControlPanel from '../components/ControlPanel';
import PositionInfo from '../components/PositionInfo';
import RecordModal from '../components/RecordModal';
import ManualModal from '../components/ManualModal';
import DockingModal from '../components/DockingModal';
import './Home.css';

// Developer mode shows the Live/Simulation switch. Open the app with ?dev=1 to turn it on
// (it is remembered in this browser) and ?dev=0 to turn it off again.
const isDevMode = () => {
  try {
    const q = new URLSearchParams(window.location.search).get('dev');
    if (q === '1') localStorage.setItem('boatDevMode', '1');
    if (q === '0') localStorage.removeItem('boatDevMode');
    return localStorage.getItem('boatDevMode') === '1';
  } catch (e) {
    return false;
  }
};

const Home = () => {
  const { position, telemetryPosition, anchors, path, clearPath, isNavigating, cancelNavigation, targetPosition, goToDockingStation, simulationMode, setSimulationMode } = useBoat();
  const [showRecordModal, setShowRecordModal] = useState(false);
  const [showManualModal, setShowManualModal] = useState(false);
  const [showDockingModal, setShowDockingModal] = useState(false);
  const [navigateMode, setNavigateMode] = useState(false);
  const [devMode] = useState(isDevMode);

  // Mount effect: fetch anchors, seed live anchors if empty
  useEffect(() => {
    const initAnchors = async () => {
      try {
        const resp = await fetch('/api/anchors'); // GET existing anchors
        if (resp.ok) {
          const data = await resp.json();
          if (data.length === 0 && !simulationMode) {
            const seedResp = await fetch('/api/anchors/seed', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ mode: 'live' })
            });
            if (seedResp.ok) console.log('Live anchors seeded on mount');
          }
          // anchors will flow via WebSocket 'anchors' message
        }
      } catch (error) {
        console.error('Failed to fetch/seed anchors:', error.message);
      }
    };
    initAnchors();
  }, []);

  const handleReload = () => {
    clearPath();
    console.log('System reloaded - path cleared');
  };

  const handleNavigate = () => {
    setNavigateMode(!navigateMode);
  };

  const handleCancel = () => {
    cancelNavigation();
    setNavigateMode(false);
  };

  const handleDockingStation = () => {
    setShowDockingModal(true);
  };

  const handleGoToDocking = () => {
    goToDockingStation();
  };

  const toggleSimulation = async () => {
    const willBeSimulation = !simulationMode;

    const message = willBeSimulation
      ? 'Switch to SIMULATION?\n\nThe anchors will be replaced by test anchors, a fake boat will start, and live data will be ignored.'
      : 'Switch back to LIVE?\n\nThe simulator will stop and the anchors will be reset to the default live layout.';
    if (!window.confirm(message)) return;

    setSimulationMode(willBeSimulation);
    console.log('Simulation mode:', willBeSimulation ? 'ON' : 'OFF');

    if (willBeSimulation) {
      // 1. Seed simulation anchors
      try {
        const seedResponse = await fetch('/api/anchors/seed', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'simulation' }) // <--- KEY ADDITION
        });
        if (seedResponse.ok) {
          const data = await seedResponse.json();
          console.log('Anchors seeded:', data);
        } else {
          console.warn('Anchor seed endpoint returned:', seedResponse.status);
        }
      } catch (error) {
        console.error('Failed to seed anchors:', error.message);
      }

      // 2. Start simulate-esp32.js
      try {
        const simResponse = await fetch('/api/simulation/start', { method: 'POST' });
        const simData = await simResponse.json();
        console.log('Simulation start:', simData);
      } catch (error) {
        console.error('Failed to start simulation:', error.message);
      }
    } else {
      // 3. Stop simulate-esp32.js
      try {
        const simResponse = await fetch('/api/simulation/stop', { method: 'POST' });
        const simData = await simResponse.json();
        console.log('Simulation stop:', simData);
      } catch (error) {
        console.error('Failed to stop simulation:', error.message);
      }

      // 4. Seed live anchors (firmware geometry)
      try {
        const seedResponse = await fetch('/api/anchors/seed', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'live' })
        });
        if (seedResponse.ok) {
          const data = await seedResponse.json();
          console.log('Live anchors seeded:', data);
        } else {
          console.warn('Live anchor seed returned:', seedResponse.status);
        }
      } catch (error) {
        console.error('Failed to seed live anchors:', error.message);
      }
    }
  };

  return (
    <div className="home-page">
      {devMode && (
        <div className="simulation-toggle-bar">
          <span className="dev-tag">DEV</span>
          <label className="toggle-label">
            <input
              type="checkbox"
              checked={simulationMode}
              onChange={toggleSimulation}
              className="toggle-checkbox"
            />
            <span className="toggle-slider"></span>
            <span className="toggle-text">
              {simulationMode ? 'Simulation (test data)' : 'Live (real boat)'}
            </span>
          </label>
        </div>
      )}

      <div className="home-content">
        <div className="map-section">
          <div className="map-container-wrapper">
            <h3>Live Maritime Map</h3>
            <CartesianPlane 
              position={position}
              anchors={anchors}
              path={path}
              navigateMode={navigateMode}
              onNavigateModeChange={setNavigateMode}
              targetPosition={targetPosition}
            />
          </div>
          <PositionInfo 
            position={telemetryPosition}
            waypointCount={path.length}
          />
        </div>

        <ControlPanel
          onRecordPosition={() => setShowRecordModal(true)}
          onReload={handleReload}
          onNavigate={handleNavigate}
          onManual={() => setShowManualModal(true)}
          onCancel={handleCancel}
          onDockingStation={handleDockingStation}
          onGoToDocking={handleGoToDocking}
          isNavigating={isNavigating}
          navigateMode={navigateMode}
        />
      </div>

      {showRecordModal && (
        <RecordModal
          position={position}
          onClose={() => setShowRecordModal(false)}
        />
      )}

      {showManualModal && (
        <ManualModal
          onClose={() => setShowManualModal(false)}
        />
      )}

      {showDockingModal && (
        <DockingModal
          onClose={() => setShowDockingModal(false)}
        />
      )}
    </div>
  );
};

export default Home;
