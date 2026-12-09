import React, { useState, useEffect } from 'react';
import { useBoat } from '../context/BoatContext';
import WaypointList from '../components/WaypointList';
import './History.css';

const History = () => {
  const { startNavigation, waypoints, removeWaypoint, loadWaypoints, archiveWaypoint, loadArchivedWaypoints } = useBoat();
  const [selectedPoints, setSelectedPoints] = useState([]);

  useEffect(() => {
    loadWaypoints();
  }, [loadWaypoints]);

  const handleSelectWaypoint = (waypoint) => {
    if (selectedPoints.length < 2) {
      if (!selectedPoints.find(p => p.id === waypoint.id)) {
        setSelectedPoints([...selectedPoints, waypoint]);
      }
    }
  };

  const handleCancelSelection = () => {
    setSelectedPoints([]);
  };

  const handleDeploy = async () => {
    if (selectedPoints.length === 2) {
      // Navigate to Point A first, then Point B
      startNavigation(selectedPoints[0]);
      alert(`Route deployed! Boat will navigate to ${selectedPoints[0].name} first, then ${selectedPoints[1].name}.`);
      setSelectedPoints([]);
    }
  };

  const handleDelete = async (id) => {
    if (window.confirm('Are you sure you want to delete this waypoint?')) {
      await removeWaypoint(id);
      loadWaypoints();
    }
  };

  const handleArchive = async (id) => {
    const waypoint = waypoints.find(w => w.id === id);
    if (waypoint) {
      await archiveWaypoint(waypoint);
      await loadWaypoints(); // Reload history
      await loadArchivedWaypoints(); // Reload archive
      alert('Waypoint moved to archive');
    }
  };

  const handleExportCSV = () => {
    if (waypoints.length === 0) {
      alert('No history data to export');
      return;
    }

    // Create CSV content
    const headers = ['Timestamp', 'X Position (m)', 'Y Position (m)', 'Event Type'];
    
    const rows = waypoints.map(wp => {
      // The exact same robust net we cast in Archive.js
      const rawDate = wp.timestamp || wp.time || wp.created_at || wp.createdAt || wp.date;
      const formattedDate = rawDate ? new Date(rawDate).toLocaleString() : 'Unknown Date';

      return [
        `"${formattedDate}"`, // Wrapped in quotes to prevent Excel column splitting
        wp.x?.toFixed(3) || '0.000',
        wp.y?.toFixed(3) || '0.000',
        wp.event_type || 'waypoint'
      ];
    });

    const csvContent = [
      headers.join(','),
      ...rows.map(row => row.join(','))
    ].join('\n');

    // Create download link
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    
    link.setAttribute('href', url);
    link.setAttribute('download', `boat_history_${new Date().toISOString().split('T')[0]}.csv`);
    link.style.visibility = 'hidden';
    
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
<div className="history-page">
      <div className="history-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
        
        <h2 style={{ margin: 0 }}>Position History</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: '15px' }}>
          <div className="selection-info">
            {selectedPoints.length > 0 && (
              <span style={{ fontWeight: 'bold', color: '#64748b' }}>Selected: {selectedPoints.length}/2</span>
            )}
          </div>
          
          <button className="btn btn-primary export-csv-btn" onClick={handleExportCSV}>
            📊 Export to CSV
          </button>
        </div>

      </div>
      {selectedPoints.length > 0 && (
        <div className="selection-panel">
          <div className="selected-points">
            <div className="point-badge">
              <span className="label">Point A:</span>
              <span className="name">{selectedPoints[0]?.name}</span>
            </div>
            {selectedPoints.length === 2 && (
              <div className="point-badge">
                <span className="label">Point B:</span>
                <span className="name">{selectedPoints[1]?.name}</span>
              </div>
            )}
          </div>
          <div className="selection-actions">
            <button className="btn btn-danger" onClick={handleCancelSelection}>
              Cancel Selection
            </button>
            {selectedPoints.length === 2 && (
              <button className="btn btn-success" onClick={handleDeploy}>
                Deploy A → B
              </button>
            )}
          </div>
        </div>
      )}

      <WaypointList
        waypoints={waypoints}
        selectedPoints={selectedPoints}
        onSelect={handleSelectWaypoint}
        onDelete={handleDelete}
        onArchive={handleArchive}
        loading={false}
        selectionMode={true}
        showArchive={true}
      />
    </div>
  );
};

export default History;
