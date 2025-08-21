#!/usr/bin/env node

/**
 * System Requirements Check for Superbuzz Backend
 * Runs after npm install to verify system requirements
 */

const { exec } = require('child_process');
const fs = require('fs');
const path = require('path');

console.log('🔍 Checking system requirements for Superbuzz Backend...\n');

let hasErrors = false;

// Check Node.js version
function checkNodeVersion() {
  const nodeVersion = process.version;
  const majorVersion = parseInt(nodeVersion.slice(1).split('.')[0]);
  
  if (majorVersion >= 18) {
    console.log(`✅ Node.js ${nodeVersion} (OK)`);
  } else {
    console.log(`❌ Node.js ${nodeVersion} (Requires Node.js 18+)`);
    hasErrors = true;
  }
}

// Check FFmpeg installation
function checkFFmpeg() {
  return new Promise((resolve) => {
    const command = process.platform === 'win32' ? 'ffmpeg.exe -version' : 'ffmpeg -version';
    
    exec(command, (error, stdout) => {
      if (error) {
        console.log('❌ FFmpeg not found');
        console.log('   Install with:');
        if (process.platform === 'linux') {
          console.log('   Ubuntu/Debian: sudo apt update && sudo apt install ffmpeg');
          console.log('   CentOS/RHEL: sudo yum install epel-release && sudo yum install ffmpeg');
        } else if (process.platform === 'darwin') {
          console.log('   macOS: brew install ffmpeg');
        } else {
          console.log('   Download from: https://ffmpeg.org/download.html');
        }
        hasErrors = true;
      } else {
        const version = stdout.split('\n')[0];
        console.log(`✅ ${version} (OK)`);
      }
      resolve();
    });
  });
}

// Check if .env file exists
function checkEnvFile() {
  if (fs.existsSync('.env')) {
    console.log('✅ .env file found (OK)');
  } else {
    console.log('⚠️  .env file not found (You may need to create one)');
  }
}

// Check media directories
function checkMediaDirectories() {
  const dirs = ['media', 'media/live', 'media/recorded', 'media/hls', 'media/uploads'];
  let allExist = true;
  
  dirs.forEach(dir => {
    if (!fs.existsSync(dir)) {
      allExist = false;
    }
  });
  
  if (allExist) {
    console.log('✅ Media directories exist (OK)');
  } else {
    console.log('⚠️  Some media directories missing (Will be created automatically)');
  }
}

// Main check function
async function runChecks() {
  console.log('📋 System Requirements Check\n');
  
  checkNodeVersion();
  await checkFFmpeg();
  checkEnvFile();
  checkMediaDirectories();
  
  console.log('\n' + '='.repeat(50));
  
  if (hasErrors) {
    console.log('❌ System check failed! Please fix the issues above.');
    console.log('📖 See DEPLOYMENT.md for detailed instructions.');
    
    // Don't exit with error code to allow npm install to complete
    // Just warn the user
    console.log('\n⚠️  Warning: Application may not work properly until requirements are met.');
  } else {
    console.log('✅ All system requirements met!');
    console.log('🚀 You can now start the application with: npm start');
  }
  
  console.log('');
}

// Run checks
runChecks().catch(console.error);
