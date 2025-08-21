/**
 * Script to fix all recorded streams
 * Run with: node fix-all-streams.js
 */

const fs = require('fs');
const path = require('path');
const config = require('./config');
const mongoose = require('mongoose');
require('./Models/stream/stream.model');
const Stream = mongoose.model('Stream');

// Connect to MongoDB
mongoose.connect(config.mongodb.uri, {
  useNewUrlParser: true,
  useUnifiedTopology: true
}).then(() => {
  console.log('Connected to MongoDB');
  main().catch(err => {
    console.error('Error in main:', err);
    process.exit(1);
  });
}).catch(err => {
  console.error('MongoDB connection error:', err);
  process.exit(1);
});

/**
 * Fix all recorded streams
 */
async function main() {
  try {
    // Find all recorded streams
    const streams = await Stream.find({ isRecorded: true });
    console.log(`Found ${streams.length} recorded streams`);

    // Process each stream
    for (const stream of streams) {
      await fixStream(stream.streamKey);
    }

    console.log('All streams fixed successfully');
    process.exit(0);
  } catch (error) {
    console.error('Error fixing streams:', error);
    process.exit(1);
  }
}

/**
 * Fix a single stream
 * @param {string} streamKey - Stream key
 */
async function fixStream(streamKey) {
  try {
    console.log(`Fixing stream: ${streamKey}`);
    
    const mediaRoot = config.mediaServer.http.mediaroot;
    const recordedDir = path.join(mediaRoot, 'recorded', streamKey);
    
    // Check if the recorded directory exists
    if (!fs.existsSync(recordedDir)) {
      console.log(`Recorded directory does not exist: ${recordedDir}`);
      return;
    }
    
    // Fix master playlist
    await fixMasterPlaylist(streamKey);
    
    // Fix index playlist
    await fixIndexPlaylist(streamKey);
    
    // Fix variant playlists
    await fixVariantPlaylists(streamKey);
    
    console.log(`Stream fixed successfully: ${streamKey}`);
  } catch (error) {
    console.error(`Error fixing stream ${streamKey}:`, error);
  }
}

/**
 * Fix master playlist
 * @param {string} streamKey - Stream key
 */
async function fixMasterPlaylist(streamKey) {
  const mediaRoot = config.mediaServer.http.mediaroot;
  const recordedDir = path.join(mediaRoot, 'recorded', streamKey);
  const masterPlaylistPath = path.join(recordedDir, 'master.m3u8');
  
  console.log(`Fixing master playlist: ${masterPlaylistPath}`);
  
  try {
    // Check for variant directories
    const dirents = fs.readdirSync(recordedDir, { withFileTypes: true });
    const dirs = dirents
      .filter(dirent => dirent.isDirectory())
      .map(dirent => dirent.name);
    
    console.log(`Found directories: ${dirs.join(', ')}`);
    
    // Check for numeric directories (0, 1, 2)
    const numericDirs = dirs.filter(dir => !isNaN(parseInt(dir)));
    
    // Check for named directories (720p, 480p, 360p)
    const namedDirs = dirs.filter(dir => ['720p', '480p', '360p'].includes(dir));
    
    // Prefer numeric directories, fall back to named directories
    const variantDirs = numericDirs.length > 0 ? numericDirs : namedDirs;
    
    if (variantDirs.length === 0) {
      console.log(`No variant directories found for stream: ${streamKey}`);
      return;
    }
    
    // Generate a master playlist
    let masterPlaylist = '#EXTM3U\n#EXT-X-VERSION:3\n';
    
    // Map directory names to resolutions and bandwidths
    const dirToResolution = {
      '0': { resolution: '1280x720', bandwidth: 2500000, name: '720p' },
      '1': { resolution: '854x480', bandwidth: 1000000, name: '480p' },
      '2': { resolution: '640x360', bandwidth: 500000, name: '360p' },
      '720p': { resolution: '1280x720', bandwidth: 2500000, name: '720p' },
      '480p': { resolution: '854x480', bandwidth: 1000000, name: '480p' },
      '360p': { resolution: '640x360', bandwidth: 500000, name: '360p' }
    };
    
    // Add entries for each variant
    variantDirs.forEach(dir => {
      const info = dirToResolution[dir] || { 
        resolution: '1280x720', 
        bandwidth: 2500000, 
        name: dir 
      };
      
      masterPlaylist += `#EXT-X-STREAM-INF:BANDWIDTH=${info.bandwidth},RESOLUTION=${info.resolution},NAME="${info.name}"\n`;
      masterPlaylist += `${dir}/index.m3u8\n`;
    });
    
    // Save the master playlist
    fs.writeFileSync(masterPlaylistPath, masterPlaylist);
    console.log(`Created master playlist: ${masterPlaylistPath}`);
  } catch (error) {
    console.error(`Error fixing master playlist: ${error.message}`);
  }
}

/**
 * Fix index playlist
 * @param {string} streamKey - Stream key
 */
async function fixIndexPlaylist(streamKey) {
  const mediaRoot = config.mediaServer.http.mediaroot;
  const recordedDir = path.join(mediaRoot, 'recorded', streamKey);
  const indexPlaylistPath = path.join(recordedDir, 'index.m3u8');
  
  console.log(`Fixing index playlist: ${indexPlaylistPath}`);
  
  try {
    // Create a redirect to master.m3u8
    const redirectPlaylist = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:PROGRAM-ID=1\nmaster.m3u8\n';
    
    // Save the index playlist
    fs.writeFileSync(indexPlaylistPath, redirectPlaylist);
    console.log(`Created index playlist redirect: ${indexPlaylistPath}`);
  } catch (error) {
    console.error(`Error fixing index playlist: ${error.message}`);
  }
}

/**
 * Fix variant playlists
 * @param {string} streamKey - Stream key
 */
async function fixVariantPlaylists(streamKey) {
  const mediaRoot = config.mediaServer.http.mediaroot;
  const recordedDir = path.join(mediaRoot, 'recorded', streamKey);
  
  console.log(`Fixing variant playlists: ${recordedDir}`);
  
  try {
    // Check for variant directories
    const dirents = fs.readdirSync(recordedDir, { withFileTypes: true });
    const dirs = dirents
      .filter(dirent => dirent.isDirectory())
      .map(dirent => dirent.name);
    
    // Process numeric directories (0, 1, 2)
    const numericDirs = dirs.filter(dir => !isNaN(parseInt(dir)));
    
    // Process named directories (720p, 480p, 360p)
    const namedDirs = dirs.filter(dir => ['720p', '480p', '360p'].includes(dir));
    
    // Map between numeric and named variants
    const variantMap = {
      '0': '720p',
      '1': '480p',
      '2': '360p',
      '720p': '0',
      '480p': '1',
      '360p': '2'
    };
    
    // Process numeric directories first
    for (const dir of numericDirs) {
      const variantPath = path.join(recordedDir, dir);
      const namedDir = variantMap[dir];
      
      // Fix variant playlist
      await fixVariantPlaylist(variantPath);
      
      // Create named directory if it doesn't exist
      if (namedDir && !namedDirs.includes(namedDir)) {
        const namedPath = path.join(recordedDir, namedDir);
        
        // Create directory
        if (!fs.existsSync(namedPath)) {
          fs.mkdirSync(namedPath, { recursive: true });
          console.log(`Created named directory: ${namedPath}`);
        }
        
        // Copy index.m3u8
        const indexPath = path.join(variantPath, 'index.m3u8');
        const namedIndexPath = path.join(namedPath, 'index.m3u8');
        
        if (fs.existsSync(indexPath)) {
          fs.copyFileSync(indexPath, namedIndexPath);
          console.log(`Copied index.m3u8 from ${dir} to ${namedDir}`);
        }
        
        // Copy segment files
        const files = fs.readdirSync(variantPath);
        const segmentFiles = files.filter(file => file.endsWith('.ts'));
        
        for (const file of segmentFiles) {
          const sourcePath = path.join(variantPath, file);
          const targetPath = path.join(namedPath, file);
          
          fs.copyFileSync(sourcePath, targetPath);
        }
        
        console.log(`Copied ${segmentFiles.length} segment files from ${dir} to ${namedDir}`);
      }
    }
    
    // Process named directories if no numeric directories exist
    if (numericDirs.length === 0) {
      for (const dir of namedDirs) {
        const variantPath = path.join(recordedDir, dir);
        const numericDir = variantMap[dir];
        
        // Fix variant playlist
        await fixVariantPlaylist(variantPath);
        
        // Create numeric directory if it doesn't exist
        if (numericDir) {
          const numericPath = path.join(recordedDir, numericDir);
          
          // Create directory
          if (!fs.existsSync(numericPath)) {
            fs.mkdirSync(numericPath, { recursive: true });
            console.log(`Created numeric directory: ${numericPath}`);
          }
          
          // Copy index.m3u8
          const indexPath = path.join(variantPath, 'index.m3u8');
          const numericIndexPath = path.join(numericPath, 'index.m3u8');
          
          if (fs.existsSync(indexPath)) {
            fs.copyFileSync(indexPath, numericIndexPath);
            console.log(`Copied index.m3u8 from ${dir} to ${numericDir}`);
          }
          
          // Copy segment files
          const files = fs.readdirSync(variantPath);
          const segmentFiles = files.filter(file => file.endsWith('.ts'));
          
          for (const file of segmentFiles) {
            const sourcePath = path.join(variantPath, file);
            const targetPath = path.join(numericPath, file);
            
            fs.copyFileSync(sourcePath, targetPath);
          }
          
          console.log(`Copied ${segmentFiles.length} segment files from ${dir} to ${numericDir}`);
        }
      }
    }
  } catch (error) {
    console.error(`Error fixing variant playlists: ${error.message}`);
  }
}

/**
 * Fix a variant playlist
 * @param {string} variantPath - Path to variant directory
 */
async function fixVariantPlaylist(variantPath) {
  console.log(`Fixing variant playlist: ${variantPath}`);
  
  try {
    // Check for segment files
    const files = fs.readdirSync(variantPath);
    const segmentFiles = files.filter(file => file.endsWith('.ts'));
    
    if (segmentFiles.length === 0) {
      console.log(`No segment files found in: ${variantPath}`);
      return;
    }
    
    // Sort segment files by number
    segmentFiles.sort((a, b) => {
      const numA = parseInt(a.match(/segment_(\d+)\.ts/)[1]);
      const numB = parseInt(b.match(/segment_(\d+)\.ts/)[1]);
      return numA - numB;
    });
    
    // Generate playlist
    let playlist = '#EXTM3U\n';
    playlist += '#EXT-X-VERSION:3\n';
    playlist += '#EXT-X-TARGETDURATION:4\n';
    playlist += `#EXT-X-MEDIA-SEQUENCE:${segmentFiles.length > 10 ? segmentFiles.length - 10 : 0}\n`;
    playlist += '#EXT-X-INDEPENDENT-SEGMENTS\n';
    
    // Add the last 10 segments (or all if less than 10)
    const lastSegments = segmentFiles.slice(-10);
    
    lastSegments.forEach(segment => {
      playlist += '#EXTINF:4.0,\n';
      playlist += `${segment}\n`;
    });
    
    // Add end marker
    playlist += '#EXT-X-ENDLIST\n';
    
    // Save the playlist
    const playlistPath = path.join(variantPath, 'index.m3u8');
    fs.writeFileSync(playlistPath, playlist);
    console.log(`Created variant playlist: ${playlistPath}`);
  } catch (error) {
    console.error(`Error fixing variant playlist: ${error.message}`);
  }
} 