import React from 'react';
import './WaypointList.css';

const WaypointList = ({
  waypoints,
  selectedPoints = [],
  onSelect,
  onDelete,
  onRestore,
  onArchive,
  onAddSetpoint,
  loading,
  selectionMode = false,
  showRestore = false,
  showArchive = false,
  showAddSetpoint = false,
  readOnly = false
}) => {
  const isSelected = (waypoint) => {
    return selectedPoints.some(p => p.id === waypoint.id);
  };

  const getSelectionLabel = (waypoint) => {
    const index = selectedPoints.findIndex(p => p.id === waypoint.id);
    if (index === 0) return 'A';
    if (index === 1) return 'B';
    return null;
  };

  if (loading) {
    return <div className="loading">Loading waypoints...</div>;
  }

  if (waypoints.length === 0) {
    return <div className="empty-state">No waypoints found</div>;
  }

  return (
    <div className="waypoint-list">
      {waypoints.map((waypoint) => (
        <div 
          key={waypoint.id} 
          className={`waypoint-item ${isSelected(waypoint) ? 'selected' : ''} ${selectionMode ? 'selectable' : ''}`}
          onClick={() => selectionMode && onSelect && onSelect(waypoint)}
        >
          <div className="waypoint-info">
            {isSelected(waypoint) && (
              <div className="selection-badge">
                Point {getSelectionLabel(waypoint)}
              </div>
            )}
            <h4>{waypoint.name}</h4>
            <p className="coords">
              X: {waypoint.x?.toFixed(3) || '0.000'}, Y: {waypoint.y?.toFixed(3) || '0.000'}
            </p>
            <p className="timestamp">
              {new Date(waypoint.timestamp).toLocaleString()}
            </p>
          </div>
          {!readOnly && (
            <div className="waypoint-actions">
            {showAddSetpoint && onAddSetpoint && (
              <button
              className="btn-icon btn-add-setpoint"
              onClick={(e) => {
                e.stopPropagation();
                onAddSetpoint(waypoint);
              }}
              title="Add setpoint from archive"
              >
              ➕
              </button>
            )}
              {showArchive && onArchive && (
                <button 
                  className="btn-icon btn-archive" 
                  onClick={(e) => {
                    e.stopPropagation();
                    onArchive(waypoint.id);
                  }}
                  title="Archive waypoint"
                >
                  📦
                </button>
              )}
              {showRestore && onRestore && (
                <button 
                  className="btn-icon btn-restore" 
                  onClick={(e) => {
                    e.stopPropagation();
                    onRestore(waypoint.id);
                  }}
                  title="Restore to history"
                >
                  ↩️
                </button>
              )}
              {onDelete && (
                <button 
                  className="btn-icon btn-delete" 
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete(waypoint.id);
                  }}
                  title="Delete"
                >
                  🗑️
                </button>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
};

export default WaypointList;
