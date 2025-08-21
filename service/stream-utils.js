const fs = require('fs');
const path = require('path');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const ffmpeg = require('fluent-ffmpeg');
const moment = require('moment');
const { v4: uuidv4 } = require('uuid');

// Initialize S3 client
const s3Client = new S3Client({
  region: process.env.REGION || 'us-east-1',
  credentials: {
    accessKeyId: process.env.ACCESS_KEY_ID,
    secretAccessKey: process.env.SECRET_ACCESS_KEY
  }
});

const BUCKET_NAME = process.env.BUCKET || 'superbuzz-streams';

/**
 * Upload a file to S3
 * @param {string} filePath - Local path to the file
 * @param {string} key - S3 key (path) for the file
 * @returns {Promise<Object>} - S3 response and URL
 */
async function uploadToS3(filePath, key) {
  try {
    // Read the file
    const fileContent = fs.readFileSync(filePath);
    
    // Set the parameters
    const params = {
      Bucket: BUCKET_NAME,
      Key: key,
      Body: fileContent,
      ContentType: 'video/mp4',
      CacheControl: 'max-age=86400'
    };
    
    // Upload to S3
    const command = new PutObjectCommand(params);
    const s3Response = await s3Client.send(command);
    
    // Generate the URL
    const fileUrl = `https://${BUCKET_NAME}.s3.${process.env.REGION || 'us-east-1'}.amazonaws.com/${key}`;
    
    return {
      success: true,
      url: fileUrl,
      response: s3Response
    };
  } catch (error) {
    console.error("Error uploading to S3:", error);
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * Convert HLS segments to MP4 and upload to S3
 * @param {string} streamName - Name of the stream
 * @param {string} hlsPath - Path to the HLS directory
 * @returns {Promise<Object>} - Upload result
 */
async function processAndUploadHLS(streamName, hlsPath) {
  return new Promise((resolve, reject) => {
    const timestamp = moment().format('YYYY-MM-DD_HH-mm-ss');
    const outputFile = path.join('./media/uploads', `${streamName}_${timestamp}.mp4`);
    const m3u8File = path.join(hlsPath, 'index.m3u8');
    
    if (!fs.existsSync(m3u8File)) {
      return reject(new Error(`HLS playlist not found: ${m3u8File}`));
    }
    
    ffmpeg(m3u8File)
      .outputOptions(['-c', 'copy'])
      .output(outputFile)
      .on('end', async () => {
        console.log(`Successfully converted HLS to MP4: ${outputFile}`);
        
        // Upload to S3
        const s3Key = `streams/${streamName}/${path.basename(outputFile)}`;
        const uploadResult = await uploadToS3(outputFile, s3Key);
        
        if (uploadResult.success) {
          console.log(`Successfully uploaded to S3: ${uploadResult.url}`);
          
          // Remove local file after successful upload if needed
          // fs.unlinkSync(outputFile);
          
          resolve(uploadResult);
        } else {
          reject(new Error(`Failed to upload to S3: ${uploadResult.error}`));
        }
      })
      .on('error', (err) => {
        console.error('Error converting HLS to MP4:', err);
        reject(err);
      })
      .run();
  });
}

/**
 * Capture a live stream segment and upload to S3
 * @param {string} streamName - Name of the stream
 * @param {number} duration - Duration in seconds to capture
 * @returns {Promise<Object>} - Upload result
 */
async function captureAndUploadSegment(streamName, duration = 30) {
  const config = require('../config');
  const mediaServerHost = config.mediaServer.host;
  const rtmpPort = config.mediaServer.rtmp.port;
  
  return new Promise((resolve, reject) => {
    const timestamp = moment().format('YYYY-MM-DD_HH-mm-ss');
    const outputFile = path.join('./media/recordings', `${streamName}_${timestamp}.mp4`);
    
    ffmpeg(`rtmp://${mediaServerHost}:${rtmpPort}/live/${streamName}`)
      .inputOptions(['-t', duration.toString()])
      .outputOptions(['-c', 'copy'])
      .output(outputFile)
      .on('end', async () => {
        console.log(`Successfully captured segment: ${outputFile}`);
        
        // Upload to S3
        const s3Key = `segments/${streamName}/${path.basename(outputFile)}`;
        const uploadResult = await uploadToS3(outputFile, s3Key);
        
        if (uploadResult.success) {
          console.log(`Successfully uploaded segment to S3: ${uploadResult.url}`);
          resolve(uploadResult);
        } else {
          reject(new Error(`Failed to upload segment to S3: ${uploadResult.error}`));
        }
      })
      .on('error', (err) => {
        console.error('Error capturing segment:', err);
        reject(err);
      })
      .run();
  });
}

/**
 * Save stream metadata to database
 * @param {Object} streamData - Stream metadata
 * @returns {Promise<Object>} - Stream record
 */
async function saveStreamMetadata(streamData) {
  try {
    // This would integrate with your existing Stream model
    // For example:
    // const Stream = require('../Models/stream/stream.model');
    // const stream = new Stream({
    //   name: streamData.name,
    //   userId: streamData.userId,
    //   startTime: new Date(),
    //   duration: streamData.duration,
    //   s3Url: streamData.s3Url
    // });
    // await stream.save();
    // return stream;
    
    // For now, just return the data
    return {
      success: true,
      data: streamData
    };
  } catch (error) {
    console.error("Error saving stream metadata:", error);
    return {
      success: false,
      error: error.message
    };
  }
}

module.exports = {
  uploadToS3,
  processAndUploadHLS,
  captureAndUploadSegment,
  saveStreamMetadata
}; 