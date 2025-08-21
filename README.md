# 🎬 Superbuzz Backend

A comprehensive live streaming platform backend built with Node.js, featuring real-time streaming, user management, gift systems, and cloud integration.

## ✨ Features

- 🎥 **Live Streaming**: RTMP ingestion with HLS/DASH playback
- 👥 **User Management**: Authentication with JWT and Firebase
- 🎁 **Gift System**: Virtual gifts and wallet functionality
- ☁️ **Cloud Integration**: AWS S3, CloudFront, CloudWatch
- 📊 **Analytics**: Real-time metrics and monitoring
- 🔄 **Media Processing**: FFmpeg-based transcoding and recording

## 🏗️ Architecture

- **Backend API**: Express.js with MongoDB
- **Media Streaming**: Node Media Server with FFmpeg
- **Authentication**: JWT + Firebase Admin SDK
- **File Storage**: AWS S3 with CloudFront CDN
- **Monitoring**: CloudWatch metrics and health checks

## 📊 Codebase Stats

- **~11,000 lines of code** across 80+ files
- **Well-organized architecture** with proper separation of concerns
- **Comprehensive error handling** and logging
- **Production-ready** with PM2 process management

## 🚀 Quick Start

### Prerequisites
- Node.js 18+ 
- FFmpeg (required for media streaming)
- MongoDB
- AWS account (for S3/CloudFront features)

### Installation
```bash
# Clone the repository
git clone <your-repo-url>
cd superbuzz_backend

# Install dependencies (includes system check)
npm install

# Configure environment
cp .env.example .env
# Edit .env with your configuration

# Start the application
npm start
```

## 🛠️ Deployment

For production deployment on Linux servers, see [DEPLOYMENT.md](./DEPLOYMENT.md) for detailed instructions.

### Quick Deploy
```bash
# Install dependencies
npm install

# Check system requirements
npm run check-system

# Start with PM2
npm run pm2:start
```

## 📁 Project Structure

```
superbuzz_backend/
├── Models/           # Database models
├── controllers/      # API controllers
├── routes/          # Express routes
├── utils/           # Utility functions
├── service/         # Business logic services
├── middlewares/     # Express middlewares
├── media/           # Media files storage
├── config.js        # Configuration management
├── app.js           # Main application
├── media-server.js  # Media streaming server
└── ecosystem.config.js # PM2 configuration
```

## 🔧 Configuration

Key environment variables:
- `MONGODB_URI`: MongoDB connection string
- `JWT_SECRET`: JWT signing secret
- `AWS_ACCESS_KEY_ID`: AWS credentials
- `AWS_SECRET_ACCESS_KEY`: AWS credentials
- `FFMPEG_PATH`: FFmpeg executable path (auto-detected)

## 📡 API Endpoints

- `POST /api/v1/auth/*` - Authentication
- `POST /api/v1/stream/*` - Stream management
- `POST /api/v1/gift/*` - Gift system
- `POST /api/v1/wallet/*` - Wallet operations
- `GET /health` - Health check

## 🎬 Media Streaming

- **RTMP Ingestion**: `rtmp://your-server:1935/live/STREAM_KEY`
- **HLS Playback**: `http://your-server:8589/live/STREAM_KEY/index.m3u8`
- **Recording**: Automatic recording to S3

## 🔍 Monitoring

- Health checks on `/health`
- CloudWatch metrics (if enabled)
- PM2 process monitoring
- Real-time logs with `npm run logs`

## 🧪 Testing

```bash
# Run tests
npm test

# Run tests in watch mode
npm run test:watch

# Check system requirements
npm run check-system
```

## 📚 Scripts

- `npm start` - Start development server
- `npm run media-server` - Start media server only
- `npm run pm2:start` - Start with PM2
- `npm run pm2:logs` - View PM2 logs
- `npm run check-system` - Verify system requirements

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Run tests
5. Submit a pull request

## 📄 License

This project is licensed under the MIT License.

## 🆘 Support

For deployment issues:
1. Check `npm run check-system`
2. Review [DEPLOYMENT.md](./DEPLOYMENT.md)
3. Verify FFmpeg installation
4. Check logs with `npm run logs`

---

**Built with ❤️ for live streaming**
