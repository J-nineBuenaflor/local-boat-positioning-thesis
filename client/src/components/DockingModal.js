import React, { useState, useEffect } from 'react';
import { useBoat } from '../context/BoatContext';
import './Modal.css';

const DockingModal = ({ onClose }) => {
  const { dockingStation, updateDockingStation, resetDockingStation } = useBoat();
  const [x, setX] = useState(dockingStation.x.toString());
  const [y, setY] = useState(dockingStation.y.toString());
  const [loading, setLoading] = useState(false);
  const [bounds, setBounds] = useState(null);

  useEffect(() => {
    fetch('/api/anchors/bounds')
    .then(r => r.json())
    .then(data => {
      if (data && data.min_x !== null && data.min_x !== undefined) {
        setBounds(data);
      } else {
        setBounds(null);
      }
    })
    .catch(err => {
      console.error('Failed to fetch bounds:', err);
      setBounds(null);
    });
  }, []);

  const handleSave = async () => {
    const xCoord = parseFloat(x);
    const yCoord = parseFloat(y);

    if (isNaN(xCoord) || isNaN(yCoord)) {
      alert('Invalid coordinates');
      return;
    }

    if (bounds && (xCoord < bounds.min_x || xCoord > bounds.max_x || yCoord < bounds.min_y || yCoord > bounds.max_y)) {
      alert('Setpoint is not in range.');
      return;
    }

    try {
      setLoading(true);
      updateDockingStation(xCoord, yCoord);
      alert('Docking station position updated!');
      onClose();
    } catch (error) {
      alert('Failed to update docking station');
    } finally {
      setLoading(false);
    }
  };

  const handleReset = () => {
    if (!bounds) return;
    resetDockingStation();
    setX('0');
    setY('0');
    alert('Docking station reset to origin (0, 0)');
    onClose();
  };

  return (
    <div className="modal active" onClick={onClose}>
    <div className="modal-content" onClick={(e) => e.stopPropagation()}>
    <div className="modal-header">
    <h2>Edit Docking Station</h2>
    <button className="close-btn" onClick={onClose}>&times;</button>
    </div>
    <div className="modal-body">
    <div className="form-group">
    <label htmlFor="dockX">X Coordinate (meters):</label>
    <input
    type="number"
    id="dockX"
    value={x}
    onChange={(e) => setX(e.target.value)}
    placeholder={bounds ? `Enter X coordinate (${bounds.min_x} to ${bounds.max_x})` : 'Enter X coordinate'}
    step="0.1"
    min={bounds ? bounds.min_x : undefined}
    max={bounds ? bounds.max_x : undefined}
    autoFocus
    />
    </div>
    <div className="form-group">
    <label htmlFor="dockY">Y Coordinate (meters):</label>
    <input
    type="number"
    id="dockY"
    value={y}
    onChange={(e) => setY(e.target.value)}
    placeholder={bounds ? `Enter Y coordinate (${bounds.min_y} to ${bounds.max_y})` : 'Enter Y coordinate'}
    step="0.1"
    min={bounds ? bounds.min_y : undefined}
    max={bounds ? bounds.max_y : undefined}
    />
    </div>
    <p style={{ fontSize: '0.875rem', color: '#64748b', marginTop: '0.5rem' }}>
    {bounds
      ? `Range: ${bounds.min_x} to ${bounds.max_x} meters (X), ${bounds.min_y} to ${bounds.max_y} meters (Y)`
      : 'Range: loading from anchor positions...'}
      </p>
      </div>
      <div className="modal-footer">
      <button
      className="btn btn-secondary"
      onClick={handleReset}
      disabled={!bounds}
      style={{ marginRight: 'auto' }}
      >
      Reset to Origin (0,0)
      </button>
      <button
      className="btn btn-primary"
      onClick={handleSave}
      disabled={loading || !bounds}
      >
      {loading ? 'Saving...' : bounds ? 'Save Position' : 'Waiting for anchor bounds...'}
      </button>
      <button className="btn btn-secondary" onClick={onClose}>
      Cancel
      </button>
      </div>
      </div>
      </div>
  );
};

export default DockingModal;
