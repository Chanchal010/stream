/**
 * CloudFront Invalidator
 * Handles invalidation of CloudFront paths with retry logic
 */

const { CloudFrontClient, CreateInvalidationCommand } = require('@aws-sdk/client-cloudfront');
const config = require('../config');

// Create CloudFront client with configuration from env variables
const cloudfrontClient = new CloudFrontClient({
  region: config.aws.s3.region,
  credentials: {
    accessKeyId: config.aws.s3.credentials.accessKeyId,
    secretAccessKey: config.aws.s3.credentials.secretAccessKey
  }
});

/**
 * Create a CloudFront invalidation for paths
 * 
 * @param {Array<String>} paths - Array of paths to invalidate
 * @returns {Promise<Object>} - CloudFront invalidation result
 */
async function createInvalidation(paths) {
  if (!config.aws.cloudfront.enabled) {
    console.log('CloudFront invalidation is disabled');
    return null;
  }
  
  if (!paths || !paths.length) {
    console.log('No paths to invalidate');
    return null;
  }
  
  // Ensure paths start with /
  const formattedPaths = paths.map(path => path.startsWith('/') ? path : `/${path}`);
  
  // Generate a reference ID based on timestamp
  const reference = `superbuzz-${Date.now()}`;
  
  const params = {
    DistributionId: config.aws.cloudfront.distributionId,
    InvalidationBatch: {
      CallerReference: reference,
      Paths: {
        Quantity: formattedPaths.length,
        Items: formattedPaths
      }
    }
  };
  
  // Implement retry logic
  let retries = 0;
  const maxRetries = config.aws.cloudfront.maxRetries;
  const retryDelay = config.aws.cloudfront.retryDelay;
  let lastError;
  
  while (retries <= maxRetries) {
    try {
      // Attempt to create invalidation
      const command = new CreateInvalidationCommand(params);
      const response = await cloudfrontClient.send(command);
      
      console.log(`Successfully created CloudFront invalidation for ${formattedPaths.length} paths`);
      console.log(`Invalidation ID: ${response.Invalidation.Id}`);
      return response;
    } catch (error) {
      lastError = error;
      retries++;
      
      console.error(`Error creating CloudFront invalidation (attempt ${retries}/${maxRetries + 1}): ${error.message}`);
      
      if (retries <= maxRetries) {
        // Exponential backoff
        const delay = retryDelay * Math.pow(2, retries - 1);
        console.log(`Retrying in ${delay}ms...`);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
  }
  
  // If we reach here, all retries failed
  throw new Error(`Failed to create CloudFront invalidation after ${maxRetries + 1} attempts: ${lastError.message}`);
}

/**
 * Invalidate a specific S3 key in CloudFront
 * 
 * @param {String} s3Key - S3 key to invalidate
 * @returns {Promise<Object>} - CloudFront invalidation result
 */
async function invalidateS3Key(s3Key) {
  if (!config.aws.cloudfront.enabled) {
    return null;
  }
  
  // Normalize and format the path for CloudFront
  const path = `/${s3Key}`;
  
  return createInvalidation([path]);
}

/**
 * Invalidate a list of manifest files (m3u8)
 * 
 * @param {Array<String>} s3Keys - Array of S3 keys to invalidate
 * @returns {Promise<Object>} - CloudFront invalidation result
 */
async function invalidateManifests(s3Keys) {
  if (!config.aws.cloudfront.enabled || !s3Keys || !s3Keys.length) {
    return null;
  }
  
  // Filter only m3u8 files and format for CloudFront
  const paths = s3Keys
    .filter(key => key.endsWith('.m3u8'))
    .map(key => `/${key}`);
  
  if (!paths.length) {
    console.log('No manifest files to invalidate');
    return null;
  }
  
  return createInvalidation(paths);
}

module.exports = {
  cloudfrontClient,
  createInvalidation,
  invalidateS3Key,
  invalidateManifests
}; 