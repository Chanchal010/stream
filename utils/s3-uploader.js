/**
 * S3 Uploader
 * Handles uploading files to S3 with retry logic
 */

const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const fs = require('fs');
const path = require('path');
const mime = require('mime-types');
const config = require('../config');

// Create S3 client with configuration from env variables
const s3Client = new S3Client({
  region: config.aws.s3.credentials.region,
  credentials: {
    accessKeyId: config.aws.s3.credentials.accessKeyId,
    secretAccessKey: config.aws.s3.credentials.secretAccessKey
  }
});

/**
 * Upload a file to S3 with retry logic
 * 
 * @param {String} filePath - Local file path
 * @param {String} s3Key - S3 key (path in bucket)
 * @param {Object} options - Upload options
 * @returns {Promise<Object>} - S3 upload result
 */
async function uploadToS3(filePath, s3Key, options = {}) {
  const {
    contentType = mime.lookup(filePath) || 'application/octet-stream',
    cacheControl,
    acl = config.aws.s3.acl,
    maxRetries = config.aws.s3.maxRetries,
    retryDelay = config.aws.s3.retryDelay
  } = options;
  
  // Read file content
  const fileContent = fs.readFileSync(filePath);
  
  // Create upload parameters
  const uploadParams = {
    Bucket: config.aws.s3.bucket,
    Key: s3Key,
    Body: fileContent,
    ContentType: contentType,
    ACL: acl
  };
  
  // Add cache control if specified
  if (cacheControl) {
    uploadParams.CacheControl = cacheControl;
  }
  
  // Implement retry logic
  let retries = 0;
  let lastError;
  
  while (retries <= maxRetries) {
    try {
      // Attempt to upload file
      const command = new PutObjectCommand(uploadParams);
      const response = await s3Client.send(command);
      
      console.log(`Successfully uploaded ${filePath} to s3://${config.aws.s3.bucket}/${s3Key}`);
      return response;
    } catch (error) {
      lastError = error;
      retries++;
      
      console.error(`Error uploading to S3 (attempt ${retries}/${maxRetries + 1}): ${error.message}`);
      
      if (retries <= maxRetries) {
        // Exponential backoff
        const delay = retryDelay * Math.pow(2, retries - 1);
        console.log(`Retrying in ${delay}ms...`);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
  }
  
  // If we reach here, all retries failed
  throw new Error(`Failed to upload ${filePath} after ${maxRetries + 1} attempts: ${lastError.message}`);
}

/**
 * Determine appropriate cache control based on file type
 * 
 * @param {String} filePath - Local file path
 * @returns {String|undefined} - Cache control header or undefined
 */
function getCacheControl(filePath) {
  const isManifest = filePath.endsWith('.m3u8');
  
  if (isManifest) {
    return config.aws.s3.cacheControl.manifest;
  } else if (filePath.endsWith('.ts')) {
    return config.aws.s3.cacheControl.segment;
  }
  
  return undefined;
}

/**
 * Convert local file path to S3 key
 * 
 * @param {String} filePath - Local file path
 * @param {String} basePath - Base directory path to remove
 * @returns {String} - S3 key
 */
function getS3Key(filePath, basePath) {
  // Normalize paths to use forward slashes
  const normalizedFilePath = filePath.replace(/\\/g, '/');
  const normalizedBasePath = basePath.replace(/\\/g, '/');
  
  // Remove base path from file path
  let relativePath = normalizedFilePath;
  if (normalizedFilePath.startsWith(normalizedBasePath)) {
    relativePath = normalizedFilePath.substring(normalizedBasePath.length);
  }
  
  // Remove leading slash if present
  if (relativePath.startsWith('/')) {
    relativePath = relativePath.substring(1);
  }
  
  // Combine with S3 prefix
  return path.join(config.aws.s3.prefix, relativePath).replace(/\\/g, '/');
}

module.exports = {
  s3Client,
  uploadToS3,
  getCacheControl,
  getS3Key
}; 