/**
 * Centralized configuration for the Superbuzz streaming platform
 * Reads all configuration from environment variables
 * Validates required variables and provides sensible defaults where appropriate
 */

const path = require('path');
require('dotenv').config();

// Helper function to get default FFmpeg path based on platform
function getDefaultFFmpegPath() {
  if (process.platform === 'win32') {
    return path.resolve(__dirname, 'ffmpeg', 'ffmpeg-master-latest-win64-gpl', 'bin', 'ffmpeg.exe');
  } else {
    return '/usr/bin/ffmpeg';
  }
}

// Helper function to validate required environment variables
const validateEnv = (varName, validator = null) => {
  const value = process.env[varName];
  
  if (value === undefined || value === '') {
    console.error(`❌ ERROR: Required environment variable ${varName} is missing`);
    return false;
  }
  
  if (validator && !validator(value)) {
    console.error(`❌ ERROR: Environment variable ${varName} failed validation`);
    return false;
  }
  
  return true;
};

// Helper function to parse numeric environment variables
const parseNumeric = (varName, defaultValue) => {
  const value = process.env[varName];
  if (value === undefined) return defaultValue;
  
  const parsed = parseInt(value, 10);
  if (isNaN(parsed)) {
    console.error(`❌ WARNING: Environment variable ${varName} is not a valid number, using default: ${defaultValue}`);
    return defaultValue;
  }
  
  return parsed;
};

// Helper function to parse boolean environment variables
const parseBoolean = (varName, defaultValue) => {
  const value = process.env[varName];
  if (value === undefined) return defaultValue;
  
  if (value.toLowerCase() === 'true') return true;
  if (value.toLowerCase() === 'false') return false;
  
  console.error(`❌ WARNING: Environment variable ${varName} is not a valid boolean, using default: ${defaultValue}`);
  return defaultValue;
};

// Define configuration structure
const config = {
  // Server configuration
  server: {
    port: parseNumeric('PORT', 3946),
    environment: process.env.NODE_ENV || 'development',
    stateless: parseBoolean('STATELESS_MODE', true),
    shutdownTimeoutMs: parseNumeric('SHUTDOWN_TIMEOUT_MS', 30000),
    host: process.env.SERVER_HOST || 'localhost',
  },
  
  // MongoDB configuration
  mongodb: {
    uri: process.env.MONGO_URI || 'mongodb://localhost:27017/superbuzz',
  },
  
  // Media Server Configuration
  mediaServer: {
    host: process.env.MEDIA_SERVER_HOST || '65.1.65.192',
    rtmp: {
      port: parseNumeric('RTMP_PORT', 1935),
      chunk_size: parseNumeric('RTMP_CHUNK_SIZE', 60000),
      gop_cache: parseBoolean('RTMP_GOP_CACHE', true),
      ping: parseNumeric('RTMP_PING', 30),
      ping_timeout: parseNumeric('RTMP_PING_TIMEOUT', 60)
    },
    http: {
      port: parseNumeric('HTTP_PORT', 8589),
      mediaroot: process.env.MEDIA_ROOT || './media',
      allow_origin: process.env.CORS_ALLOW_ORIGIN || '*'
    },
    auth: {
      secret: process.env.MEDIA_AUTH_SECRET || 'default-media-secret',
      tokenExpiry: parseNumeric('MEDIA_TOKEN_EXPIRY', 4 * 60 * 60) // 4 hours
    },
    auth: {
      api: true,
      api_user: process.env.MEDIA_SERVER_API_USER || 'admin',
      api_pass: process.env.MEDIA_SERVER_API_PASS || 'superbuzz2024',
      play: parseBoolean('MEDIA_SERVER_AUTH_PLAY', false),
      publish: parseBoolean('MEDIA_SERVER_AUTH_PUBLISH', false),
      secret: process.env.MEDIA_SERVER_SECRET || 'superbuzz2024secretkey'
    },
    trans: {
      ffmpeg: process.env.FFMPEG_PATH ?
        (path.isAbsolute(process.env.FFMPEG_PATH) ?
          process.env.FFMPEG_PATH :
          path.resolve(__dirname, process.env.FFMPEG_PATH)) :
        getDefaultFFmpegPath(),
      // HLS segment settings optimized for live recording
      hlsSettings: {
        segmentLength: parseNumeric('HLS_SEGMENT_LENGTH', 2),   // 2-second segments for responsiveness
        listSize: parseNumeric('HLS_LIST_SIZE', 6),             // 6 segments (12 seconds buffer)
        cleanup: parseBoolean('HLS_AUTO_CLEANUP', true),        // Auto cleanup old segments
        allowCache: parseBoolean('HLS_ALLOW_CACHE', false),     // Disable caching for live content
        independentSegments: parseBoolean('HLS_INDEPENDENT_SEGMENTS', true), // Better seeking
      },

      // Live recording optimization settings
      liveRecording: {
        enabled: parseBoolean('LIVE_RECORDING_ENABLED', true),
        maxRetries: parseNumeric('LIVE_RECORDING_MAX_RETRIES', 3),
        retryDelay: parseNumeric('LIVE_RECORDING_RETRY_DELAY', 5000),
        watchdogInterval: parseNumeric('LIVE_RECORDING_WATCHDOG_INTERVAL', 5000),
        segmentTimeout: parseNumeric('LIVE_RECORDING_SEGMENT_TIMEOUT', 15000),
        bufferSize: parseNumeric('LIVE_RECORDING_BUFFER_SIZE', 3000), // KB
        maxBitrate: parseNumeric('LIVE_RECORDING_MAX_BITRATE', 1800), // Kbps
      },
      // Adaptive bitrate settings
      adaptiveBitrate: {
        enabled: parseBoolean('ADAPTIVE_BITRATE_ENABLED', true),
        variantsConfig: process.env.BITRATE_VARIANTS ? 
          JSON.parse(process.env.BITRATE_VARIANTS) : 
          [
            { name: '720p', width: 1280, height: 720, bitrate: '2500k', audio: '128k' },
            { name: '480p', width: 854, height: 480, bitrate: '1000k', audio: '96k' },
            { name: '360p', width: 640, height: 360, bitrate: '500k', audio: '64k' }
          ]
      },
      tasks: [
        {
          app: 'live',
          hls: true,
          hlsFlags: process.env.HLS_FLAGS || '[hls_time=2:hls_list_size=3:hls_flags=delete_segments:hls_allow_cache=0]',
          dash: true,
          dashFlags: process.env.DASH_FLAGS || '[f=dash:window_size=3:extra_window_size=5]'
        }
      ]
    },
    // Streaming bitrate ladder (for adaptive streaming)
    bitrateVariants: process.env.BITRATE_VARIANTS ? 
      JSON.parse(process.env.BITRATE_VARIANTS) : 
      [
        { name: '720p', width: 1280, height: 720, bitrate: '2500k' },
        { name: '480p', width: 854, height: 480, bitrate: '1000k' },
        { name: '360p', width: 640, height: 360, bitrate: '500k' }
      ]
  },

    recordedVideo: {
    // Specific settings for recorded video processing
    segmentDuration: parseNumeric('RECORDED_SEGMENT_DURATION', 6), // Longer segments for recorded content
    keepAllSegments: parseBoolean('RECORDED_KEEP_ALL_SEGMENTS', true), // Don't delete old segments
    fastStart: parseBoolean('RECORDED_FAST_START', true), // Enable fast start for better streaming
    qualityPreset: process.env.RECORDED_QUALITY_PRESET || 'medium', // Better quality for recorded content
    crf: parseNumeric('RECORDED_CRF', 23), // Constant Rate Factor for good quality
    gopSize: parseNumeric('RECORDED_GOP_SIZE', 60), // GOP size suitable for seeking
    maxFileSize: parseNumeric('MAX_VIDEO_FILE_SIZE', 500 * 1024 * 1024), // 500MB max
    maxDuration: parseNumeric('MAX_VIDEO_DURATION', 7200), // 2 hours max
    allowedFormats: process.env.ALLOWED_VIDEO_FORMATS ?
      process.env.ALLOWED_VIDEO_FORMATS.split(',') :
      ['.mp4', '.avi', '.mov', '.mkv', '.webm']
  },

  // Processing Configuration
  processing: {
    maxConcurrentJobs: parseNumeric('MAX_CONCURRENT_JOBS', 3),
    maxQueueSize: parseNumeric('MAX_QUEUE_SIZE', 50),
    jobTimeout: parseNumeric('JOB_TIMEOUT', 30 * 60 * 1000), // 30 minutes
    retryAttempts: parseNumeric('RETRY_ATTEMPTS', 3),
    retryDelays: process.env.RETRY_DELAYS ?
      JSON.parse(process.env.RETRY_DELAYS) :
      [1000, 3000, 5000], // Progressive delays in ms
    cleanupInterval: parseNumeric('CLEANUP_INTERVAL', 5 * 60 * 1000), // 5 minutes
    jobHistoryRetention: parseNumeric('JOB_HISTORY_RETENTION', 24 * 60 * 60 * 1000) // 24 hours
  },

  // Logging and Monitoring Configuration
  logging: {
    level: process.env.LOG_LEVEL || 'info',
    enableStructuredLogging: parseBoolean('ENABLE_STRUCTURED_LOGGING', true),
    enableErrorTracking: parseBoolean('ENABLE_ERROR_TRACKING', true),
    logToFile: parseBoolean('LOG_TO_FILE', false),
    logFilePath: process.env.LOG_FILE_PATH || './logs/app.log',
    maxLogFileSize: parseNumeric('MAX_LOG_FILE_SIZE', 10 * 1024 * 1024), // 10MB
    maxLogFiles: parseNumeric('MAX_LOG_FILES', 5)
  },

  // Monitoring Configuration
  monitoring: {
    enableMetrics: parseBoolean('ENABLE_METRICS', true),
    metricsPort: parseNumeric('METRICS_PORT', 9090),
    healthCheckInterval: parseNumeric('HEALTH_CHECK_INTERVAL', 30000), // 30 seconds
    alertThresholds: {
      queueSize: parseNumeric('ALERT_QUEUE_SIZE_THRESHOLD', 40),
      processingTime: parseNumeric('ALERT_PROCESSING_TIME_THRESHOLD', 20 * 60 * 1000), // 20 minutes
      errorRate: parseNumeric('ALERT_ERROR_RATE_THRESHOLD', 0.1), // 10%
      diskUsage: parseNumeric('ALERT_DISK_USAGE_THRESHOLD', 0.9) // 90%
    }
  },
  
  // AWS Configuration
  aws: {
    s3: {
      credentials: {
        region: process.env.REGION || 'us-east-1',
        accessKeyId: process.env.ACCESS_KEY_ID,
        secretAccessKey: process.env.SECRET_ACCESS_KEY
      },
      bucket: process.env.BUCKET || 'superbuzz-streams',
      bucketName: process.env.BUCKET || 'superbuzz-streams', // For compatibility with PlaybackUrlGenerator
      region: process.env.REGION || 'us-east-1', // For compatibility with PlaybackUrlGenerator
      prefix: process.env.AWS_S3_PREFIX || 'hls',
      acl: process.env.AWS_S3_ACL || null,
      uploadEnabled: parseBoolean('AWS_UPLOAD_ENABLED', true),
      maxRetries: parseNumeric('AWS_MAX_RETRIES', 3),
      retryDelay: parseNumeric('AWS_RETRY_DELAY_MS', 1000),
      cacheControl: {
        manifest: process.env.CACHE_CONTROL_MANIFEST || 'max-age=3, s-maxage=2, stale-while-revalidate=60',
        segment: process.env.CACHE_CONTROL_SEGMENT || 'max-age=86400'
      }
    },
    cloudfront: {
      enabled: parseBoolean('CLOUDFRONT_ENABLED', false),
      distributionId: process.env.CLOUDFRONT_DISTRIBUTION_ID,
      maxRetries: parseNumeric('CLOUDFRONT_MAX_RETRIES', 3),
      retryDelay: parseNumeric('CLOUDFRONT_RETRY_DELAY_MS', 1000)
    },
    cloudwatch: {
      enabled: parseBoolean('CLOUDWATCH_METRICS_ENABLED', false),
      region: process.env.REGION || 'us-east-1',
      namespace: process.env.CLOUDWATCH_NAMESPACE || 'Superbuzz',
      metricPublishInterval: parseNumeric('CLOUDWATCH_PUBLISH_INTERVAL_SEC', 60)
    }
  },
  
  // JWT Authentication
  jwt: {
    secret: process.env.USER_ACCESS_TOKEN_SECRET || process.env.JWT_SECRET || 'superbuzz_jwt_secret_key_for_development_only',
    expiresIn: parseNumeric('JWT_EXPIRATION', 86400)
  },
  
  // Mailer Configuration
  mailer: {
    host: process.env.MAIL_HOST,
    port: parseNumeric('MAIL_PORT', 587),
    secure: parseBoolean('MAIL_SECURE', false),
    auth: {
      user: process.env.MAIL_USER,
      pass: process.env.MAIL_PASS
    },
    from: process.env.MAIL_FROM || 'noreply@superbuzz.com'
  },
  
  // Health Check Configuration
  health: {
    uploaderQueueThreshold: parseNumeric('HEALTH_UPLOADER_QUEUE_THRESHOLD', 50),
    uploaderErrorThreshold: parseNumeric('HEALTH_UPLOADER_ERROR_THRESHOLD', 5),
    metricsPublishEnabled: parseBoolean('HEALTH_METRICS_ENABLED', true),
    healthCheckInterval: parseNumeric('HEALTH_CHECK_INTERVAL_SEC', 60)
  }
};

// Validate required environment variables
const requiredVars = [
  // Core server requirements
  { name: 'MONGO_URI', validator: (val) => val.includes('mongodb://') || val.includes('mongodb+srv://') },
  
  // Media server requirements (if using S3 for recording/storage)
  ...(process.env.USE_AWS === 'true' ? [
    { name: 'REGION' },
    { name: 'ACCESS_KEY_ID' },
    { name: 'SECRET_ACCESS_KEY' },
    { name: 'BUCKET' }
  ] : []),
  
  // JWT requirements for authentication
  { name: 'USER_ACCESS_TOKEN_SECRET', validator: (val) => val.length >= 32 },
  
  // AWS S3 and CloudFront requirements (if enabled)
  ...(config.aws.s3.uploadEnabled ? [
    { name: 'REGION' },
    { name: 'ACCESS_KEY_ID' },
    { name: 'SECRET_ACCESS_KEY' },
    { name: 'BUCKET' }
  ] : []),
  
  ...(config.aws.cloudfront.enabled ? [
    { name: 'CLOUDFRONT_DISTRIBUTION_ID' }
  ] : []),
  
  // AWS CloudWatch requirements (if enabled)
  ...(config.aws.cloudwatch.enabled ? [
    { name: 'REGION' },
    { name: 'ACCESS_KEY_ID' },
    { name: 'SECRET_ACCESS_KEY' }
  ] : []),
];

// Validate all required environment variables
let validationPassed = true;
const missingVars = [];

for (const reqVar of requiredVars) {
  const varName = reqVar.name;
  const varValue = process.env[varName];
  
  if (reqVar.required !== false && (varValue === undefined || varValue === '')) {
    validationPassed = false;
    missingVars.push(varName);
  }
}

if (!validationPassed) {
  console.error('\n❌ Configuration validation failed. Please check your environment variables.');
  console.error('Missing required variables:', missingVars.join(', '));
  
  // Don't exit in test environment
  if (process.env.NODE_ENV !== 'test' && !process.env.JEST_WORKER_ID) {
    process.exit(1);
  }
}

// Add validation function to config for testing
config.validateConfig = () => {
  return validationPassed;
};

module.exports = config; 