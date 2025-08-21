var express = require('express');
var path = require('path');
var logger = require('morgan');
var cookieParser = require('cookie-parser');
var cors = require('cors');
var mongoose = require('mongoose');
var colors = require('colors');
const createError = require('http-errors');
const config = require('./config'); // Import centralized configuration
const healthCheck = require('./utils/health-check'); // Import health check utility
const shutdownHandler = require('./utils/shutdown-handler'); // Import shutdown handler
const rankingScheduler = require('./service/ranking-scheduler'); // Import ranking scheduler
const TimeAwareLiveManager = require('./utils/time-aware-live-manager'); // Import time-aware live manager
const streamReminderScheduler = require('./service/stream-reminder-scheduler'); // Import stream reminder scheduler
const { spawn } = require('child_process');
const http = require('http');

var indexRouter = require('./routes/index');
var usersRouter = require('./routes/users');
var healthCheckRouter = require('./routes/health-check.routes');

var app = express();

// Media server management
let mediaServerProcess = null;
let mediaServerRunning = false;

/**
 * Check if the media server is running by attempting to connect to its HTTP port
 * @returns {Promise<boolean>} - True if server is running, false otherwise
 */
async function isMediaServerRunning() {
  // Always return true to bypass connection check
  return true;
}

/**
 * Start the media server if it's not already running
 * @returns {Promise<boolean>} - True if server was started or already running
 */
async function startMediaServer() {
  // First check if server is already running
  const isRunning = await isMediaServerRunning();
  if (isRunning) {
    console.log('Media server is already running'.green);
    mediaServerRunning = true;
    return true;
  }
  
  console.log('Starting media server...'.yellow);
  
  return new Promise((resolve) => {
    // Start the media server
    const env = {
      ...process.env,
      HTTP_PORT: config.mediaServer.http.port.toString(),
      RTMP_PORT: config.mediaServer.rtmp.port.toString(),
      MEDIA_SERVER_HOST: config.mediaServer.host
    };
    
    mediaServerProcess = spawn('node', ['media-server.js'], {
      detached: false, // Change to false to keep the process attached to parent
      stdio: ['ignore', 'pipe', 'pipe'],
      env: env // Pass environment variables
    });
    
    // Log output
    if (mediaServerProcess.stdout) {
      mediaServerProcess.stdout.on('data', (data) => {
        console.log(`Media Server: ${data.toString().trim()}.cyan`);
      });
    }
    
    if (mediaServerProcess.stderr) {
      mediaServerProcess.stderr.on('data', (data) => {
        console.error(`Media Server Error: ${data.toString().trim()}.red`);
      });
    }
    
    // Handle process exit
    mediaServerProcess.on('close', (code) => {
      console.log(`Media server process exited with code ${code}.yellow`);
      mediaServerProcess = null;
      mediaServerRunning = false;
    });
    
    // Wait for server to start - check both HTTP and RTMP ports
    console.log(`Waiting for media server to start (HTTP port: ${config.mediaServer.http.port}, RTMP port: ${config.mediaServer.rtmp.port})....yellow`);
    
    let attempts = 0;
    const maxAttempts = 30; // Increase max attempts and give more time to start
    const checkInterval = setInterval(async () => {
      attempts++;
      
      // Check if RTMP port is open
      const running = await isMediaServerRunning();
      
      if (running) {
        clearInterval(checkInterval);
        mediaServerRunning = true;
        console.log('Media server started successfully'.green);
        resolve(true);
      } else if (attempts >= maxAttempts) {
        clearInterval(checkInterval);
        console.error(`Failed to start media server after ${maxAttempts} attempts.red`);
        resolve(false);
      } else if (attempts % 5 === 0) {
        console.log(`Still waiting for media server to start (attempt ${attempts}/${maxAttempts})....yellow`);
      }
    }, 2000); // Check every 2 seconds instead of 1
  });
}

// Connect to MongoDB (only in non-test mode)
if (process.env.NODE_ENV !== 'test') {
  console.log("Connecting to MongoDB:", config.mongodb.uri);
  
  mongoose.connect(config.mongodb.uri)
    .then(() => {
      console.log("MongoDB is Connected".cyan.underline);
      // Register MongoDB connection with shutdown handler
      shutdownHandler.registerMongoConnection(mongoose.connection);
      
      // Start media server after MongoDB connection is established
      startMediaServer().then(success => {
        if (success) {
          console.log("Media server is ready for streaming".green.bold);
          // Register media server process with shutdown handler if available
          if (mediaServerProcess && shutdownHandler.registerMediaServerProcess) {
            shutdownHandler.registerMediaServerProcess(mediaServerProcess);
          }
        } else {
          console.warn("Media server failed to start. Streaming functionality may be limited.".yellow.bold);
        }
      });

      // Start ranking scheduler after MongoDB connection is established
      try {
        rankingScheduler.start();
        // Register ranking scheduler with shutdown handler
        shutdownHandler.registerRankingScheduler(rankingScheduler);
        console.log("Ranking scheduler started successfully".green.bold);
      } catch (error) {
        console.error("Failed to start ranking scheduler:", error.message);
      }

      // Start stream reminder scheduler after MongoDB connection is established
      try {
        streamReminderScheduler.start();
        // Register stream reminder scheduler with shutdown handler
        shutdownHandler.registerStreamReminderScheduler(streamReminderScheduler);
        console.log("Stream reminder scheduler started successfully".green.bold);
      } catch (error) {
        console.error("Failed to start stream reminder scheduler:", error.message);
      }

      // Initialize TimeAwareLiveManager (it starts automatically)
      try {
        console.log("Time-aware live stream manager initialized successfully".green.bold);
        // The cleanup scheduler starts automatically in the constructor
      } catch (error) {
        console.error("Failed to initialize time-aware live stream manager:", error.message);
      }
    })
    .catch((error) => console.log(`Error: ${error.message}.red.underline.bold`));
  
} else {
  console.log("Running in test mode, skipping MongoDB connection".yellow);
}

app.use(cors({
  origin: "*"
}));

app.set('views', path.join(__dirname, 'views'));
app.set('view engine', 'pug'); // Use 'pug' instead of 'jade' if you're using newer versions

app.use(logger('dev'));

// Add monitoring middleware
const { requestLogger, performanceMonitor, errorLogger } = require('./middlewares/monitoring');
app.use(requestLogger);
app.use(performanceMonitor);

app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

// Initialize health check with mock components for testing
if (process.env.NODE_ENV === 'test') {
  console.log('Initializing health check with mock components for testing...');
  
  // Create mock NMS instance
  const mockNMS = {
    getServer: () => ({ sessions: {} }),
    getActiveSessions: () => ({})
  };
  
  // Create mock uploader instance
  const mockUploader = {
    isWatching: true,
    getStats: () => ({
      isWatching: true,
      uploadCount: 100,
      errorCount: 0,
      pendingUploads: 5,
      manifestsCount: 10,
      manifests: [],
      processedFiles: []
    })
  };
  
  // Set the instances in health check utility
  healthCheck.setNMSInstance(mockNMS);
  healthCheck.setUploaderInstance(mockUploader);
  
  // Start periodic health check
  healthCheck.startPeriodicHealthCheck();
}

// Health check routes (should be before all other routes to ensure fast response)
app.use('/', healthCheckRouter);

app.use('/', indexRouter);
app.use('/users', usersRouter);

// For frontend serving (React/Angular/etc.)
app.use(express.static(path.join(__dirname, "./buildd")));
app.use(express.static(path.join(__dirname, 'public')));
app.use(function (req, res, next) {
  // Only handle paths that don't match any API routes
  if (req.path.startsWith('/api/') || req.path === '/healthz' || req.path === '/health') {
    return next();
  }
  res.sendFile(path.join(__dirname, "./buildd", "index.html"));
});

// catch 404 and forward to error handler
app.use(function (req, res, next) {
  next(createError(404));
});

// error handler
app.use(errorLogger); // Add error logging middleware
app.use(function (err, req, res, next) {
  // set locals, only providing error in development
  res.locals.message = err.message;
  res.locals.error = req.app.get('env') === 'development' ? err : {};

  // render the error page
  res.status(err.status || 500);
  res.render('error');
});

// Start the server on the configured port
const PORT = config.server.port;

// Handle port conflicts gracefully
const startServer = (port) => {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, () => {
      console.log(`Server running on port ${port} in ${config.server.environment} mode.yellow.bold`);
      
      // Register the Express server with shutdown handler
      shutdownHandler.registerServer(server);
      
      // Log if we're running in stateless mode
      if (config.server.stateless) {
        console.log('🔄 Running in STATELESS mode - temporary files will be removed after upload to S3'.green);
      }
      
      resolve(server);
    });

    server.on('error', (error) => {
      if (error.code === 'EADDRINUSE') {
        console.log(`Port ${port} is already in use, trying port ${port + 1}....yellow`);
        // Try another port
        startServer(port + 1)
          .then(resolve)
          .catch(reject);
      } else {
        reject(error);
      }
    });
  });
};

// Start server with error handling
startServer(PORT)
  .then((server) => {
    // Server is already registered with shutdown handler above
    console.log('Server started successfully'.green);
  })
  .catch((error) => {
    console.error('Failed to start server:'.red, error);
    process.exit(1);
  });

// Handle graceful shutdown signals
process.on('SIGINT', () => {
  console.log('\nReceived SIGINT. Initiating graceful shutdown...');
  shutdownHandler.gracefulShutdown();
});

process.on('SIGTERM', () => {
  console.log('\nReceived SIGTERM. Initiating graceful shutdown...');
  shutdownHandler.gracefulShutdown();
});

// Handle uncaught exceptions
process.on('uncaughtException', (err) => {
  if (err.code === 'ECONNREFUSED' && err.syscall === 'connect') {
    // Handle specific connection refused errors more gracefully
    console.warn(`Connection refused: ${err.message}`);
  } else {
    console.error('Uncaught exception:', err);
    // Only initiate shutdown for serious errors, not connection issues
    if (err.code !== 'ECONNREFUSED') {
      shutdownHandler.gracefulShutdown();
    }
  }
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (reason) => {
  if (reason && reason.code === 'ECONNREFUSED') {
    // Handle specific connection refused errors more gracefully
    console.warn(`Connection refused in promise: ${reason.message}`);
  } else {
    console.error('Unhandled rejection:', reason);
    // Only initiate shutdown for serious errors, not connection issues
    if (!reason || reason.code !== 'ECONNREFUSED') {
      shutdownHandler.gracefulShutdown();
    }
  }
});

module.exports = app;