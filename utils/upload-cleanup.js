/**
 * Upload Directory Cleanup Utility
 * Cleans up old uploaded video files from media/uploads directory
 */

const fs = require('fs');
const path = require('path');
const config = require('../config');

/**
 * Clean up old files in the uploads directory
 * @param {number} maxAgeHours - Maximum age of files to keep (in hours)
 * @returns {Promise<Object>} - Cleanup results
 */
async function cleanupUploads(maxAgeHours = 24) {
  const uploadsDir = path.join(config.mediaServer.http.mediaroot, 'uploads');
  
  if (!fs.existsSync(uploadsDir)) {
    console.log('Uploads directory does not exist, skipping cleanup');
    return { cleaned: 0, errors: 0, skipped: 0 };
  }

  const results = {
    cleaned: 0,
    errors: 0,
    skipped: 0,
    totalSize: 0
  };

  try {
    const files = fs.readdirSync(uploadsDir);
    const now = Date.now();
    const maxAge = maxAgeHours * 60 * 60 * 1000; // Convert hours to milliseconds

    console.log(`🧹 Starting cleanup of uploads directory: ${uploadsDir}`);
    console.log(`📅 Removing files older than ${maxAgeHours} hours`);

    for (const file of files) {
      const filePath = path.join(uploadsDir, file);
      
      try {
        const stats = fs.statSync(filePath);
        
        // Skip directories
        if (stats.isDirectory()) {
          results.skipped++;
          continue;
        }

        const fileAge = now - stats.mtime.getTime();
        const fileSizeMB = (stats.size / (1024 * 1024)).toFixed(2);

        if (fileAge > maxAge) {
          // File is older than max age, delete it
          fs.unlinkSync(filePath);
          results.cleaned++;
          results.totalSize += stats.size;
          console.log(`🗑️  Deleted: ${file} (${fileSizeMB} MB, ${Math.round(fileAge / (60 * 60 * 1000))} hours old)`);
        } else {
          // File is still within the retention period
          results.skipped++;
          const hoursOld = Math.round(fileAge / (60 * 60 * 1000));
          console.log(`⏳ Keeping: ${file} (${fileSizeMB} MB, ${hoursOld} hours old)`);
        }
      } catch (fileError) {
        console.error(`❌ Error processing file ${file}:`, fileError.message);
        results.errors++;
      }
    }

    const totalSizeMB = (results.totalSize / (1024 * 1024)).toFixed(2);
    console.log(`✅ Cleanup completed: ${results.cleaned} files deleted (${totalSizeMB} MB freed), ${results.skipped} files kept, ${results.errors} errors`);

  } catch (error) {
    console.error('❌ Error during uploads cleanup:', error.message);
    results.errors++;
  }

  return results;
}

/**
 * Get upload directory statistics
 * @returns {Object} - Directory statistics
 */
function getUploadStats() {
  const uploadsDir = path.join(config.mediaServer.http.mediaroot, 'uploads');
  
  if (!fs.existsSync(uploadsDir)) {
    return { fileCount: 0, totalSize: 0, oldestFile: null, newestFile: null };
  }

  try {
    const files = fs.readdirSync(uploadsDir);
    let totalSize = 0;
    let oldestTime = Date.now();
    let newestTime = 0;
    let oldestFile = null;
    let newestFile = null;
    let fileCount = 0;

    for (const file of files) {
      const filePath = path.join(uploadsDir, file);
      
      try {
        const stats = fs.statSync(filePath);
        
        if (stats.isFile()) {
          fileCount++;
          totalSize += stats.size;
          
          if (stats.mtime.getTime() < oldestTime) {
            oldestTime = stats.mtime.getTime();
            oldestFile = file;
          }
          
          if (stats.mtime.getTime() > newestTime) {
            newestTime = stats.mtime.getTime();
            newestFile = file;
          }
        }
      } catch (fileError) {
        console.warn(`Warning: Could not stat file ${file}:`, fileError.message);
      }
    }

    return {
      fileCount,
      totalSize,
      totalSizeMB: (totalSize / (1024 * 1024)).toFixed(2),
      oldestFile,
      newestFile,
      oldestAge: oldestFile ? Math.round((Date.now() - oldestTime) / (60 * 60 * 1000)) : 0,
      newestAge: newestFile ? Math.round((Date.now() - newestTime) / (60 * 60 * 1000)) : 0
    };
  } catch (error) {
    console.error('Error getting upload stats:', error.message);
    return { fileCount: 0, totalSize: 0, error: error.message };
  }
}

/**
 * Schedule automatic cleanup
 * @param {number} intervalHours - How often to run cleanup (in hours)
 * @param {number} maxAgeHours - Maximum age of files to keep (in hours)
 */
function scheduleCleanup(intervalHours = 6, maxAgeHours = 24) {
  const intervalMs = intervalHours * 60 * 60 * 1000;
  
  console.log(`📅 Scheduling upload cleanup every ${intervalHours} hours (files older than ${maxAgeHours} hours will be deleted)`);
  
  // Run initial cleanup
  cleanupUploads(maxAgeHours);
  
  // Schedule recurring cleanup
  setInterval(() => {
    console.log('🕐 Running scheduled upload cleanup...');
    cleanupUploads(maxAgeHours);
  }, intervalMs);
}

module.exports = {
  cleanupUploads,
  getUploadStats,
  scheduleCleanup
};
