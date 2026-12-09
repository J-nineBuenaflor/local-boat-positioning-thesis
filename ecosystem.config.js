module.exports = {
  apps: [
    {
      name: 'boat-positioning-server',
      script: './server/server.js',
      cwd: __dirname,
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '500M',
      env: {
        NODE_ENV: 'production',
        PORT: 5000,
        BOAT_API_KEY: process.env.BOAT_API_KEY || ''
      },
      error_file: './logs/server-error.log',
      out_file: './logs/server-out.log',
      log_file: './logs/server-combined.log',
      time: true
    },
    {
      name: 'serial-bridge',
      script: './server/scripts/serial-bridge.js',
      cwd: __dirname,
      instances: 1,
      autorestart: true,
      restart_delay: 5000,        // Wait 5s before restart (gives ESP32 time to re-enumerate)
      watch: false,
      max_memory_restart: '200M',
      env: {
        NODE_ENV: 'production'
      },
      error_file: './logs/serial-error.log',
      out_file: './logs/serial-out.log',
      log_file: './logs/serial-combined.log',
      time: true
    }
  ]
};
