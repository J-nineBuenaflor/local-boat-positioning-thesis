/**
 * Boat Positioning System Configuration
 * Centralized configuration for all system settings
 */

const CONFIG = {
    // Hardware Integration Configuration
    hardware: {
        updateInterval: 1000, // 1 second
        positionTimeout: 5000, // 5 seconds
        maxPositionAge: 30000, // 30 seconds
        autoReloadThreshold: 100, // meters
        offCourseThreshold: 15 // degrees
    },

    // TimescaleDB Configuration (for map tracker) - reads from .env
    timescaledb: {
        host: process.env.TS_HOST,
        port: process.env.TS_PORT ? parseInt(process.env.TS_PORT) : undefined,
        user: process.env.TS_USER,
        password: process.env.TS_PASSWORD,
        database: process.env.TS_DB,
        connectionLimit: 5,
        enabled: true
    },

    // MariaDB Configuration - reads from .env
    mariadb: {
        host: process.env.DB_HOST,
        port: process.env.DB_PORT ? parseInt(process.env.DB_PORT) : undefined,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME,
        table: 'position_logs',  // Your existing table
        connectionLimit: 5,
        enabled: true
    },

    // Waypoint Configuration
    waypoints: {
        maxHistory: 100,
        maxArchive: 1000,
        distanceUnit: 'nautical_miles',
        precision: 6 // decimal places for coordinates
    },

    // Navigation Configuration
    navigation: {
        defaultSpeed: 5, // knots
        turnRadius: 0.001, // degrees
        arrivalThreshold: 10, // meters
        routeUpdateInterval: 5000 // 5 seconds
    }
};

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = CONFIG;
}
