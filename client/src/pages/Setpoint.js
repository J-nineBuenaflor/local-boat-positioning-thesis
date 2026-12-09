import React, { useState, useEffect } from 'react';
import { useBoat } from '../context/BoatContext';
import SetpointModal from '../components/SetpointModal';
import './Setpoint.css';

const Setpoint = () => {
  const { setpoints, loadSetpoints, deleteSetpoint, deploySetpoints } = useBoat();
  const [showModal, setShowModal] = useState(false);
  const [selectedSetpoints, setSelectedSetpoints] = useState([]);

  useEffect(() => {
    loadSetpoints();
  }, [loadSetpoints]);

  const handleSelectSetpoint = (setpoint) => {
    const index = selectedSetpoints.findIndex(s => s.id === setpoint.id);
    if (index >= 0) {
      setSelectedSetpoints(selectedSetpoints.filter(s => s.id !== setpoint.id));
    } else {
      setSelectedSetpoints([...selectedSetpoints, setpoint]);
    }
  };

  const handleClearSelection = () => {
    setSelectedSetpoints([]);
  };

  const handleDeploy = () => {
    if (selectedSetpoints.length === 0) {
      alert('Please select at least one setpoint');
      return;
    }

    deploySetpoints(selectedSetpoints);
    alert(`Deploying route through ${selectedSetpoints.length} setpoints in order`);
    setSelectedSetpoints([]);
  };

  const handleDelete = async (id) => {
    if (window.confirm('Are you sure you want to delete this setpoint?')) {
      await deleteSetpoint(id);
      loadSetpoints();
      setSelectedSetpoints(prev => prev.filter(s => s.id !== id));
    }
  };

  const isSelected = (id) => selectedSetpoints.some(s => s.id === id);

  const getSelectionOrder = (id) => {
    const index = selectedSetpoints.findIndex(s => s.id === id);
    return index >= 0 ? index + 1 : null;
  };

  return (
    <div className="setpoint-page">
      <div className="setpoint-header">
        <h2>Setpoints</h2>
        <button className="btn btn-primary" onClick={() => setShowModal(true)}>
          <span className="icon">➕</span>
          Manual Input
        </button>
      </div>

      {selectedSetpoints.length > 0 && (
        <div className="selection-panel">
          <div className="selection-info">
            <h3>Selected Route ({selectedSetpoints.length} points)</h3>
            <p>Boat will navigate through these points in order:</p>
          </div>
          <div className="selected-route-table">
            <table>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Name</th>
                  <th>X</th>
                  <th>Y</th>
                </tr>
              </thead>
              <tbody>
                {selectedSetpoints.map((setpoint, index) => (
                  <tr key={setpoint.id}>
                    <td>{index + 1}</td>
                    <td>{setpoint.name}</td>
                    <td>{Number(setpoint.x ?? 0).toFixed(3)}</td>
                    <td>{Number(setpoint.y ?? 0).toFixed(3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="selection-actions">
            <button className="btn btn-secondary" onClick={handleClearSelection}>
              Clear Selection
            </button>
            <button className="btn btn-success" onClick={handleDeploy}>
              <span className="icon">🚀</span>
              Deploy Route
            </button>
          </div>
        </div>
      )}

      <div className="setpoint-list">
        <h3>All Setpoints</h3>
        {setpoints.length === 0 ? (
          <div className="empty-state">
            <p>No setpoints created yet</p>
            <p className="empty-hint">Click "Manual Input" to create your first setpoint</p>
          </div>
        ) : (
          <div className="setpoint-grid">
            {setpoints.map((setpoint) => (
              <div
                key={setpoint.id}
                className={`setpoint-card ${isSelected(setpoint.id) ? 'selected' : ''}`}
                onClick={() => handleSelectSetpoint(setpoint)}
              >
                {isSelected(setpoint.id) && (
                  <div className="selection-badge">{getSelectionOrder(setpoint.id)}</div>
                )}
                <div className="setpoint-info">
                  <h4>{setpoint.name}</h4>
                  <div className="setpoint-coords">
                    <span>X: {Number(setpoint.x ?? 0).toFixed(3)}</span>
                    <span>Y: {Number(setpoint.y ?? 0).toFixed(3)}</span>
                  </div>
                  <div className="setpoint-time">
                    {new Date(setpoint.timestamp).toLocaleString()}
                  </div>
                </div>
                <button
                  className="delete-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDelete(setpoint.id);
                  }}
                  title="Delete setpoint"
                >
                  🗑️
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {showModal && (
        <SetpointModal
          onClose={() => {
            setShowModal(false);
            loadSetpoints();
          }}
        />
      )}
    </div>
  );
};

export default Setpoint;