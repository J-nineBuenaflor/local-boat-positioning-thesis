import React from 'react';
import { useBoat } from '../context/BoatContext';
import './ControlPanel.css';

const ControlPanel = ({ 
  onRecordPosition, 
  onReload, 
  onNavigate, 
  onManual, 
  onCancel,
  onDockingStation,
  onGoToDocking,
  isNavigating,
  navigateMode 
}) => {
  // Grab the real controls from the engine
  const {resetBoatPosition } = useBoat();

  return (
    <div className="controls-panel">
      <div className="control-group">
        <button className="btn btn-primary" onClick={onRecordPosition}>
          <span className="icon">📍</span>
          Record Position
        </button>
        
        <button className="btn btn-warning" onClick={onManual}>
          <span className="icon">✏️</span>
          Manual Input
        </button>
        
        <button className="btn btn-secondary" onClick={onReload}>
          <span className="icon">🔄</span>
          Reload System
        </button>

        <button 
          className="btn btn-info" 
          onClick={resetBoatPosition}
          title="Reset boat position to calculated centroid"
        >
          <span className="icon">🎯</span>
          Reset Position
        </button>
        
        <button 
          className={`btn btn-success ${navigateMode ? 'active' : ''}`} 
          onClick={onNavigate}
        >
          <span className="icon">🎯</span>
          {navigateMode ? 'Click Map' : 'Navigate'}
        </button>
        
        <button 
          className="btn btn-estop" 
          onClick={onCancel}
        >
          <span className="icon">🛑</span>
          EMERGENCY STOP
        </button>
      </div>

      <div className="docking-section">
        <h4>Docking Station</h4>
        <div className="docking-buttons">
          <button className="btn btn-secondary" onClick={onDockingStation}>
            <span className="icon">⚙️</span>
            Edit Position
          </button>
          <button className="btn btn-success" onClick={onGoToDocking}>
            <span className="icon">🏠</span>
            Go to Dock
          </button>
        </div>
      </div>

      {/* <div className="system-status-card">
        <div className="system-status-header">
          <div className="status-dot"></div>
          <h4>System Online - Trilateration Active</h4>
        </div>
        <p className="system-status-text">
          Time Difference of Arrival (TDoA) positioning system is receiving signals. Accuracy: ±0.5m
        </p>
      </div> */}
    </div>
  );
};

export default ControlPanel;
