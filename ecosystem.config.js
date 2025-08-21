module.exports = {
  apps: [
    {
      name: 'superbuzz-backend',
      script: 'app.js',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '1G',
      env: {
        NODE_ENV: 'production',
        PORT: 3000
      },
      error_file: './logs/backend-error.log',
      out_file: './logs/backend-out.log',
      log_file: './logs/backend-combined.log',
      time: true
    },
    {
      name: 'superbuzz-media',
      script: 'media-server.js',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '2G',
      env: {
        NODE_ENV: 'production'
      },
      error_file: './logs/media-error.log',
      out_file: './logs/media-out.log',
      log_file: './logs/media-combined.log',
      time: true
    }
  ]
};
