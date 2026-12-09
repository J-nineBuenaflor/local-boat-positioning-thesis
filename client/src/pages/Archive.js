import React, { useEffect } from 'react';
import { useBoat } from '../context/BoatContext';
import WaypointList from '../components/WaypointList';
import './Archive.css';

const Archive = () => {
  const { archivedWaypoints, loadArchivedWaypoints, restoreWaypoint, loadWaypoints, addSetpoint, loadSetpoints } = useBoat();

  useEffect(() => {
    loadArchivedWaypoints();
  }, [loadArchivedWaypoints]);

  const handleRestore = async (id) => {
    if (window.confirm('Restore this waypoint to history?')) {
      await restoreWaypoint(id);
      await loadArchivedWaypoints();
      await loadWaypoints();
      alert('Waypoint restored to history');
    }
  };

  const handleAddSetpoint = async (waypoint) => {
    try {
      const res = await fetch('/api/anchors/bounds').then(r => r.json());
      if (!res || res.min_x === null) {
        alert('No anchor bounds available — cannot add setpoint from archive.');
        return;
      }
      const x = Number(waypoint.x);
      const y = Number(waypoint.y);
      if (x < res.min_x || x > res.max_x || y < res.min_y || y > res.max_y) {
        alert(`Setpoint coordinates (${x}, ${y}) are out of bounds. Valid range: x[${res.min_x}, ${res.max_x}], y[${res.min_y}, ${res.max_y}]. Not added.`);
        return;
      }
      await addSetpoint(waypoint.name || 'Archive Setpoint', x, y);
      await loadSetpoints();
      alert('Setpoint added from archive successfully!');
    } catch (error) {
      console.error('Error adding setpoint from archive:', error);
      alert(error.message || 'Failed to add setpoint from archive.');
    }
  };

  const handleExportCSV = () => {
    if (!archivedWaypoints || archivedWaypoints.length === 0) {
      alert('There are no archived waypoints to export.');
      return;
    }

    const headers = ['ID', 'Name', 'X-Coordinate', 'Y-Coordinate', 'Timestamp'];
    const rows = archivedWaypoints.map(point => {
      const rawDate = point.timestamp || point.time || point.created_at || point.createdAt || point.date;
      const date = rawDate ? new Date(rawDate).toLocaleString() : 'Unknown Date';
      const safeName = String(point.name || 'N/A').replace(/"/g, '""');

      return [
        point.id || 'N/A',
        `"${safeName}"`,
        point.x !== undefined ? Number(point.x).toFixed(3) : 'N/A',
        point.y !== undefined ? Number(point.y).toFixed(3) : 'N/A',
        `"${date}"`
      ].join(',');
    });

    const csvContent = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);

    link.setAttribute('href', url);
    link.setAttribute('download', 'boat_archived_waypoints.csv');
    link.style.visibility = 'hidden';

    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="archive-page">
      <div className="archive-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
        <div>
          <h2 style={{ margin: 0 }}>Archives</h2>
          <p style={{ margin: '5px 0 0 0', color: '#64748b', fontSize: '14px' }}>
            Archived waypoints - Click restore to move back to history
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center' }}>
          <button className="btn btn-primary export-csv-btn" onClick={handleExportCSV}>
            📊 Export to CSV
          </button>
        </div>
      </div>

      <WaypointList
        waypoints={archivedWaypoints}
        onRestore={handleRestore}
        onAddSetpoint={handleAddSetpoint}
        loading={false}
        showRestore={true}
        showAddSetpoint={true}
      />
    </div>
  );
};

export default Archive;