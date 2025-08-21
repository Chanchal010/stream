/**
 * Script to fix symlinks for recorded streams
 * Run with: node fix-symlinks.js
 */

const fs = require('fs');
const path = require('path');
const config = require('./config');

/**
 * Create symbolic links between numeric and named variant directories
 * @param {String} streamKey - Stream key
 */
async function createVariantSymlinks(streamKey) {
    try {
        const mediaRoot = config.mediaServer.http.mediaroot;
        const recordedDir = path.join(mediaRoot, 'recorded', streamKey);
        
        if (!fs.existsSync(recordedDir)) {
            console.log(`Recorded directory does not exist: ${recordedDir}`);
            return;
        }
        
        console.log(`Processing stream: ${streamKey}`);
        
        // Map between numeric and named variants
        const variantMap = {
            '0': '720p',
            '1': '480p',
            '2': '360p'
        };
        
        // Check for numeric directories and create symbolic links to named directories
        for (const [numDir, namedDir] of Object.entries(variantMap)) {
            const numDirPath = path.join(recordedDir, numDir);
            const namedDirPath = path.join(recordedDir, namedDir);
            
            // Check if numeric directory exists
            if (fs.existsSync(numDirPath)) {
                console.log(`Found numeric directory: ${numDirPath}`);
                
                // Create named directory if it doesn't exist
                if (!fs.existsSync(namedDirPath)) {
                    try {
                        // Create directory
                        fs.mkdirSync(namedDirPath, { recursive: true });
                        console.log(`Created directory: ${namedDirPath}`);
                    } catch (error) {
                        console.error(`Error creating directory ${namedDirPath}: ${error.message}`);
                    }
                } else {
                    console.log(`Named directory already exists: ${namedDirPath}`);
                }
                
                try {
                    // Copy index.m3u8 from numeric to named directory
                    const numIndexPath = path.join(numDirPath, 'index.m3u8');
                    const namedIndexPath = path.join(namedDirPath, 'index.m3u8');
                    
                    if (fs.existsSync(numIndexPath)) {
                        fs.copyFileSync(numIndexPath, namedIndexPath);
                        console.log(`Copied index.m3u8 from ${numDir} to ${namedDir}`);
                    } else {
                        console.log(`index.m3u8 not found in ${numDirPath}`);
                    }
                    
                    // Copy all segment files
                    const segmentFiles = fs.readdirSync(numDirPath).filter(file => file.endsWith('.ts'));
                    console.log(`Found ${segmentFiles.length} segment files in ${numDirPath}`);
                    
                    for (const segFile of segmentFiles) {
                        const sourcePath = path.join(numDirPath, segFile);
                        const targetPath = path.join(namedDirPath, segFile);
                        fs.copyFileSync(sourcePath, targetPath);
                        console.log(`Copied segment file: ${segFile}`);
                    }
                    
                    console.log(`Copied ${segmentFiles.length} segment files from ${numDir} to ${namedDir}`);
                } catch (error) {
                    console.error(`Error copying files for ${namedDir}: ${error.message}`);
                }
            } else {
                console.log(`Numeric directory not found: ${numDirPath}`);
            }
        }
        
        // Also update the master playlist to include both numeric and named variants
        const masterPlaylistPath = path.join(recordedDir, 'master.m3u8');
        if (fs.existsSync(masterPlaylistPath)) {
            try {
                // Get variant configurations from config
                const variants = config.mediaServer.trans.adaptiveBitrate.variantsConfig;
                
                // Create master playlist
                let masterPlaylist = '#EXTM3U\n#EXT-X-VERSION:3\n';
                
                // Add both numeric and named variants
                variants.forEach((variant, index) => {
                    const bandwidth = parseInt(variant.bitrate.replace('k', '')) * 1000;
                    const resolution = `${variant.width}x${variant.height}`;
                    
                    // Add numeric variant
                    masterPlaylist += `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},RESOLUTION=${resolution},NAME="${index}"\n`;
                    masterPlaylist += `${index}/index.m3u8\n`;
                    
                    // Add named variant if directory exists
                    const namedDir = variantMap[index.toString()];
                    const namedDirPath = path.join(recordedDir, namedDir);
                    if (fs.existsSync(namedDirPath)) {
                        masterPlaylist += `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},RESOLUTION=${resolution},NAME="${namedDir}"\n`;
                        masterPlaylist += `${namedDir}/index.m3u8\n`;
                    }
                });
                
                // Write updated master playlist
                fs.writeFileSync(masterPlaylistPath, masterPlaylist);
                console.log(`Updated master playlist: ${masterPlaylistPath}`);
                
                // Create a simple index.m3u8 that redirects to master.m3u8
                const indexPlaylistPath = path.join(recordedDir, 'index.m3u8');
                const redirectPlaylist = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:PROGRAM-ID=1\nmaster.m3u8\n';
                fs.writeFileSync(indexPlaylistPath, redirectPlaylist);
                console.log(`Created index.m3u8 redirect: ${indexPlaylistPath}`);
            } catch (error) {
                console.error(`Error updating master playlist: ${error.message}`);
            }
        } else {
            console.log(`Master playlist not found: ${masterPlaylistPath}`);
        }
        
        console.log(`Finished processing stream: ${streamKey}`);
    } catch (error) {
        console.error(`Error creating variant symlinks: ${error.message}`);
    }
}

// Find all recorded stream directories
function findRecordedStreams() {
    const mediaRoot = config.mediaServer.http.mediaroot;
    const recordedDir = path.join(mediaRoot, 'recorded');
    
    if (!fs.existsSync(recordedDir)) {
        console.log(`Recorded directory does not exist: ${recordedDir}`);
        return [];
    }
    
    try {
        return fs.readdirSync(recordedDir, { withFileTypes: true })
            .filter(dirent => dirent.isDirectory())
            .map(dirent => dirent.name);
    } catch (error) {
        console.error(`Error reading recorded directory: ${error.message}`);
        return [];
    }
}

// Main function
async function main() {
    console.log('Starting symlink fix script...');
    
    // Find all recorded streams
    const streamKeys = findRecordedStreams();
    console.log(`Found ${streamKeys.length} recorded streams`);
    
    // Process each stream
    for (const streamKey of streamKeys) {
        await createVariantSymlinks(streamKey);
    }
    
    console.log('Finished fixing symlinks');
}

// Run the script
main().catch(error => {
    console.error('Error running script:', error);
    process.exit(1);
}); 